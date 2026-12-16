import path from "node:path";
import { CSV } from "../csv.js";
import { GenericPage } from "./pageGeneric.js";
import { HTMLTaxon } from "../htmltaxon.js";
import { HTML } from "../html.js";

export class PageTaxonList extends GenericPage {
    /**
     * @param {import("../types.js").SiteGenerator} siteGenerator
     * @param {string} title
     * @param {string} baseName
     */
    constructor(siteGenerator, title, baseName) {
        super(siteGenerator, title, baseName);
    }

    /**
     * @param {import("../types.js").Taxon[]} taxa
     * @param {import("../types.js").TaxaColDef[]|undefined} columns
     */
    render(taxa, columns) {
        let html = this.getDefaultIntro();

        html += '<div class="section">';
        html += HTML.getLink(`./${this.getBaseFileName()}.csv`, "Download CSV");
        html += "</div>";

        html += '<div class="section">';
        html += HTMLTaxon.getTaxaTable(taxa, columns);
        html += "</div>";

        this.writeFile(html);

        const csvData = taxa.map((taxon) => {
            return {
                Species: taxon.getName(),
                "Common Name": taxon.getCommonNames().join(", "),
                Origin: taxon.getStatusDescription(
                    this.getSiteGenerator().getConfig(),
                ),
            };
        });

        CSV.writeFileObject(
            path.join(this.getOutputDir(), `${this.getBaseFileName()}.csv`),
            csvData,
            ["Species", "Common Name", "Origin"],
        );
    }
}
