import {readFile,writeFile} from "node:fs/promises";
import {trainingFigureSummary} from "../frontend/src/researchPresentation.js";

if(process.argv.length!==4) {
  console.error("Usage: node tools/export-keyword-figure.mjs internal-report.json public-summary.json");
  process.exitCode=2;
} else {
  const source=JSON.parse(await readFile(process.argv[2],"utf8"));
  const summary=trainingFigureSummary(source);
  await writeFile(process.argv[3],JSON.stringify(summary,null,2)+"\n");
}
