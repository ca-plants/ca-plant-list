#!/usr/bin/env node

import { Config } from "../lib/config.js";
import { PageRenderer } from "../lib/web/renderAllPages.js";
import { Files } from "../lib/files.js";
import { Program } from "../lib/program.js";
import { Taxa } from "../lib/taxonomy/taxa.js";
import { ErrorLog } from "../lib/errorlog.js";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * @param {{outputdir:string,datadir:string,webdir:string,showFlowerErrors:boolean,render:boolean,baseHref?:string}} options
 */
async function build(options) {
    console.info("generating templates");
    const outputDir = options.outputdir;
    Files.rmDir(outputDir);
    const errorLog = new ErrorLog(outputDir + "/errors.tsv");
    const taxa = new Taxa(
        Taxa.getIncludeList(options.datadir),
        errorLog,
        options.showFlowerErrors,
    );
    const config = new Config(options.datadir);
    const generator = PageRenderer.newSiteGenerator(config, outputDir);

    const localRendererPath = "./js/pageRenderer.js";
    const rendererPath = Files.exists(localRendererPath)
        ? localRendererPath
        : path.join(Config.getPackageDir(), "lib/web/renderAllPages.js");
    const rendererImport = await import(pathToFileURL(rendererPath).toString());

    /** @type {typeof PageRenderer} */
    const renderer = rendererImport.PageRenderer;
    if (renderer === undefined) {
        throw new Error(`PageRenderer export not found in ${rendererPath}`);
    }
    if (renderer.renderAll === undefined) {
        throw new Error(
            `renderAll() not found in ${rendererPath} PageRenderer class`,
        );
    }
    renderer.renderAll(generator, config, taxa);
    errorLog.write();

    if (options.render) {
        console.info("generating site");
        Files.rmDir(options.webdir);
        await generator.generate(options.webdir, options.baseHref);
    }
}

const program = Program.getProgram();
program.option(
    "--no-render",
    "Do not render full HTML output (only build the templates)",
);

program.option(
    "-b, --baseHref <dir>",
    "Directory to prepend to all absolute links",
);

program.option("-w, --webdir", "Directory for fully processed files", "public");

program.action(build);

await program.parseAsync();
