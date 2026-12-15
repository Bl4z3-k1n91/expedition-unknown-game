import { tabularClassification } from "./tabular-classification.js";
import { registerNotebookTemplate } from "../registry.js";
import { SUBMISSION_PACKAGER } from "../packaging.js";
import { pythonJSON } from "../loaders.js";

export const packagedTabularClassification = registerNotebookTemplate("tabular-classification", {
  ...tabularClassification,
  version: "1.1.0",
  description: "External classification with submission ZIP packaging.",
  generate: input => {
    const notebook = JSON.parse(tabularClassification.generate(input));
    notebook.cells[0].source.push("\nAfter running all cells, save/download the executed notebook as submission.ipynb. Place manifest.json beside it.\nRerun the final packaging cell to download submission.zip, or run python package_submission.py in that folder.\nThe saved notebook must include every code cell's completed execution. On Kaggle/Colab, download the executed notebook first and upload it back as submission.ipynb, or package locally.\n");
    const code = `import subprocess\nimport sys\nfrom pathlib import Path\nimport json\n\nPath('package_submission.py').write_text(${pythonJSON(SUBMISSION_PACKAGER)}, encoding='utf-8')\npackaging = subprocess.run([sys.executable, 'package_submission.py'], capture_output=True, text=True)\nif packaging.returncode == 0:\n    print(packaging.stdout.strip())\n    try:\n        from IPython.display import display, FileLink\n        display(FileLink('submission.zip'))\n    except ImportError:\n        pass\nelse:\n    print(packaging.stderr.strip())\n    print('Save the fully executed notebook as submission.ipynb beside manifest.json, then rerun this cell or run python package_submission.py locally.')\n`;
    notebook.cells.push({ id: "package-submission", cell_type: "code", metadata: {}, execution_count: null, outputs: [],
      source: code.split("\n").map(line => `${line}\n`) });
    return JSON.stringify(notebook, null, 2);
  }
});
