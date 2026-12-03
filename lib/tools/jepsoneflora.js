import { scrape } from "@htmltools/scrape";
import { Files } from "../files.js";
import { SynCSV } from "./syncsv.js";
import { TaxaCSV } from "./taxacsv.js";
import { Browser } from "../utils/browser.js";

/**
 * @typedef {{
 * id:string,
 * name:string,
 * common?:string,
 * type:string,
 * }} JepsonTaxon
 */

/** @type {Object<string,string>} */
const TYPES = {
    ACC_NAME: "Accepted name",
    ILLEGITIMATE: "Illegitimate name",
    INVALID: "Invalid name",
    INVALID_SUPERFLUOUS: "Superfluous name",
    MENTIONED: "Mentioned in a note",
    MISAPPLIED: "Misapplied name",
    MISAPP_PART: "Misapplied name, in part",
    SYNONYM: "Synonym",
    SYN_INED: "Synonym ined.", //nomen ineditum, unpublished name; name not published or not validly published
    SYN_ORTH_VARIANT: "Orthographic variant",
    SYN_PART: "Synonym, in part",
    SYN_UN: "Unabridged synonym",
    UA_NOTED_NAME: "Unabridged noted name",
};

export class JepsonEFlora {
    #toolsDataPath;
    #taxa;
    #errorLog;
    /** @type {Browser|undefined} */
    #browser;

    /** @type {Map<string,JepsonTaxon>} */
    #nameInfo = new Map();
    /** @type {Map<string,string[]>} */
    #synInfo = new Map();
    /** @type {import("./syncsv.js").SynData[]} */
    #synonymsToAdd = [];

    /**
     * @param {string} toolsDataDir
     * @param {import("../taxonomy/taxa.js").Taxa} taxa
     * @param {import("../errorlog.js").ErrorLog} errorLog
     */
    constructor(toolsDataDir, taxa, errorLog) {
        this.#toolsDataPath = toolsDataDir + "/jepson-eflora";
        this.#taxa = taxa;
        this.#errorLog = errorLog;
    }

    /**
     * @param {string} dataDir
     * @param {import("../exceptions.js").Exceptions} exceptions
     * @param {boolean} update
     */
    async analyze(dataDir, exceptions, update) {
        // Create data directory if it's not there.
        Files.mkdir(this.#toolsDataPath);

        // Retrieve all Jepson indexes.
        await this.#loadIndexPages();

        const idsToUpdate = new Map();

        for (const taxon of this.#taxa.getTaxonList()) {
            const name = taxon.getName();
            if (name.includes(" unknown")) {
                continue;
            }

            const jepsInfo = this.#getJepsInfo(name);
            if (jepsInfo === undefined) {
                // Not found in the index.
                if (!exceptions.hasException(name, "jepson", "notineflora")) {
                    this.#errorLog.log(name, "not found in eFlora index");
                }
                continue;
            }

            if (taxon.getJepsonID() !== jepsInfo.id) {
                this.#errorLog.log(
                    name,
                    "Jepson ID does not match ID from eFlora index",
                    taxon.getJepsonID(),
                    jepsInfo.id,
                );
                idsToUpdate.set(name, jepsInfo.id);
            }
        }

        this.#checkSynonyms(exceptions);
        this.#checkExceptions(exceptions);

        if (update) {
            this.#updateIds(dataDir, idsToUpdate);
            this.#updateSynCSV();
        }
    }

    /**
     * @param {import("../exceptions.js").Exceptions} exceptions
     */
    #checkExceptions(exceptions) {
        // Check the Jepson exceptions and make sure they still apply.
        for (const [name, v] of exceptions.getExceptions()) {
            const exceptions = v.jepson;
            if (!exceptions) {
                continue;
            }

            // Make sure the taxon is still in our list.
            const taxon = this.#taxa.getTaxon(name);
            if (!taxon) {
                // Don't process global exceptions if taxon is not in local list.
                if (this.#taxa.isSubset() && !v.local) {
                    continue;
                }
                this.#errorLog.log(
                    name,
                    "has Jepson exceptions but is not in taxa.tsv",
                );
                continue;
            }

            for (const [k, v] of Object.entries(exceptions)) {
                const jepsonData = this.#nameInfo.get(name);
                switch (k) {
                    case "notineflora":
                        // Make sure it is really not in eFlora.
                        if (jepsonData) {
                            this.#errorLog.log(
                                name,
                                "has Jepson notineflora exception but is in eFlora",
                            );
                        }
                        break;
                    case "synonyms":
                        {
                            const syns = v.split(",");
                            for (const syn of syns) {
                                // Make sure synonym is really in synonyms.csv.
                                if (!taxon.getSynonyms().includes(syn)) {
                                    this.#errorLog.log(
                                        name,
                                        "does not have synonym from Jepson exception",
                                        syn,
                                    );
                                }
                                // Make sure we didn't see it in the index.
                                if (this.#synInfo.has(syn)) {
                                    this.#errorLog.log(
                                        name,
                                        "does not need synonym exception",
                                        syn,
                                    );
                                }
                            }
                        }
                        break;
                    default:
                        this.#errorLog.log(
                            name,
                            "unrecognized Jepson exception",
                            k,
                        );
                }
            }
        }
    }

    /**
     * @param {import("../exceptions.js").Exceptions} exceptions
     */
    #checkSynonyms(exceptions) {
        // Make sure all synonyms in eFlora are in our list.
        for (const [synName, targetNames] of this.#synInfo.entries()) {
            for (const targetName of targetNames) {
                const taxon = this.#taxa.getTaxon(targetName);
                if (!taxon) {
                    // We're not tracking the target.
                    continue;
                }

                if (taxon.getSynonyms().includes(synName)) {
                    // Already have it.
                    continue;
                }

                this.#errorLog.log(
                    targetName,
                    "does not have synonym",
                    synName + "," + targetName,
                );
                this.#synonymsToAdd.push({
                    Former: synName,
                    Current: targetName,
                });
            }
        }

        // Make sure everything in our list is in eFlora.
        for (const taxon of this.#taxa.getTaxonList()) {
            for (const synonym of taxon.getSynonyms()) {
                const name = taxon.getName();
                const synInfo = this.#synInfo.get(synonym);
                if (!synInfo || !synInfo.includes(name)) {
                    // Ignore iNat synonyms.
                    if (synonym !== taxon.getINatSyn()) {
                        const rawSyns =
                            exceptions.getValue(name, "jepson", "synonyms") ??
                            "";
                        const syns = rawSyns.split(",");
                        if (!syns.includes(synonym)) {
                            this.#errorLog.log(
                                synonym,
                                `is in synonyms.csv but is not a synonym for ${name} in eFlora`,
                            );
                        }
                    }
                }
            }
        }
    }

    /**
     * @param {string} name
     * @returns {JepsonTaxon|undefined}
     */
    #getJepsInfo(name) {
        return this.#nameInfo.get(name);
    }

    async #loadIndexPages() {
        for (let index = 0; index < 26; index++) {
            await this.#loadNameIndex(
                String.fromCharCode("A".charCodeAt(0) + index),
            );
        }
        if (this.#browser) {
            await this.#browser.close();
            this.#browser = undefined;
        }
    }

    /**
     * @param {string} firstLetter
     */
    async #loadNameIndex(firstLetter) {
        const fileName = "index_" + firstLetter + ".html";
        const filePath = this.#toolsDataPath + "/" + fileName;
        const url =
            "https://ucjeps.berkeley.edu/eflora/eflora_index.php?index=" +
            firstLetter;

        await this.#retrieveIfNotFound(url, filePath);

        const document = scrape.parseFile(filePath);
        this.#parseIndex(document);
    }

    /**
     * @param {import("@htmltools/scrape").Root} docTree
     */
    #parseIndex(docTree) {
        const validTypes = Object.values(TYPES);
        const reUnder = /\(Under (.*)\)/;

        const contentDiv = scrape.getSubtree(
            docTree,
            (t) => scrape.getAttr(t, "class") === "eFloraTable",
        );
        if (!contentDiv) {
            throw new Error();
        }
        const rows = scrape.getSubtrees(contentDiv, (t) => t.tagName === "tr");

        for (const row of rows) {
            const cols = scrape.getSubtrees(row, (t) => t.tagName === "td");
            if (!cols || cols.length < 3) {
                continue;
            }

            const links = scrape.getSubtrees(cols[0], (t) => t.tagName === "a");
            // Should be at least one link for a species row.
            if (!links || links.length === 0) {
                continue;
            }

            const linkText = scrape.getTextContent(links[0]);
            const isGenus = !linkText.includes(" ");

            let type = scrape.getTextContent(cols[2]);
            if (!isGenus) {
                if (!type) {
                    // Some species are lacking a type; if it's one we're tracking, errors will show elsewhere, so ignore for now.
                    continue;
                }

                if (!validTypes.includes(type)) {
                    throw new Error(
                        "unrecognized type for " + linkText + ": " + type,
                    );
                }
            }

            const common = scrape.getTextContent(cols[1]);
            const name = linkText;

            const href = scrape.getAttr(links[0], "href");
            if (!href) {
                throw new Error();
            }
            const id = href.split("=")[1];

            const sciNameText = scrape.getTextContent(cols[0]);
            let under;
            if (sciNameText) {
                const m = sciNameText.match(reUnder);
                if (m) {
                    under = m[1];
                }
            }

            switch (type) {
                case TYPES.ACC_NAME:
                case TYPES.SYN_PART:
                case TYPES.SYNONYM:
                    break;
                default:
                    if (!isGenus) {
                        continue;
                    }
                    break;
            }

            if (type === TYPES.SYNONYM || type === TYPES.SYN_PART) {
                // Should have "under".
                if (!under) {
                    // As of Nov. 2026, there were 6 synonyms with no "under". All of these were broken links.
                    continue;
                }
                // If we're not tracking the target, ignore this entry.
                if (!this.#taxa.getTaxon(under)) {
                    continue;
                }

                // Add to synonyms.
                let targetNames = this.#synInfo.get(name);
                if (!targetNames) {
                    targetNames = [];
                    this.#synInfo.set(name, targetNames);
                }
                targetNames.push(under);
                continue;
            }

            // Not a synonym. Should not have "under".
            if (under) {
                throw new Error(`under = ${under} for ${name}`);
            }

            // If we're not tracking the source, ignore this entry.
            if (!this.#taxa.getTaxon(name)) {
                continue;
            }

            if (this.#nameInfo.get(name)) {
                throw new Error();
            }
            this.#nameInfo.set(name, {
                id: id,
                type: type,
                name: name,
                common: common,
            });
        }
    }

    /**
     * @param {string} url
     * @param {string} targetFile
     * @returns {Promise<Headers|undefined>}
     */
    async #retrieveIfNotFound(url, targetFile) {
        // Retrieve file if it's not there.
        if (Files.exists(targetFile)) {
            return;
        }
        console.log("retrieving " + targetFile);
        if (this.#browser === undefined) {
            this.#browser = await Browser.getInstance(false);
        }
        await this.#browser.retrieveFromCloudFlare(
            url,
            targetFile,
            ".eFloraTable",
        );
    }

    /**
     * @param {string} dataDir
     * @param {Map<string,string>} idsToUpdate
     */
    #updateIds(dataDir, idsToUpdate) {
        const taxa = new TaxaCSV(dataDir);

        for (const taxonData of taxa.getTaxa()) {
            const id = idsToUpdate.get(taxonData.taxon_name);
            if (!id) {
                continue;
            }
            taxonData["jepson id"] = id;
        }

        taxa.write();
    }

    #updateSynCSV() {
        const csv = new SynCSV("./data");
        const data = csv.getData();
        data.push(...this.#synonymsToAdd);
        csv.write();
    }
}
