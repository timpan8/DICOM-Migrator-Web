# DICOM Migrator for the web

**[Open the page](https://timpan8.github.io/DICOM-Migrator-Web/)**

Looks through a folder of DICOM files in the browser: finds broken files, puts clinic names in order, changes tags in copies, sorts images into folders and saves lists.

Everything happens on your computer. Nothing is uploaded, and the original files are never changed.

## What it does

| Page | |
|---|---|
| **Scan** | Reads the beginning of every file, also without extension, and shows what is broken. |
| **Clinics** | Links different spellings of the same clinic. |
| **Change tags** | Corrects clinic names and runs rules. Starts with a test run and saves copies. |
| **Files and tags** | Shows all tags of a file and changes them in a copy. |
| **Sort into folders** | Copies images to folders that are built from the tags. |
| **Export** | Studies, files with tags, clinic names and problems to CSV or JSON. |

## What it does not do

- **It cannot send to a PACS.** A browser cannot speak DICOM over the network. That would need a small local program, the bridge, which is planned but not built yet.
- It does not remember a scan when the tab is closed.
- It checks the header and length of each file, not the whole image.
- It does not repair files, unpack archives or anonymise.
- It is not made for archives with millions of files.

Use [DICOM Migrator for Windows](https://github.com/timpan8/DICOM-Migrator) for sending and for large archives.

## Browsers

Chrome and Edge can save to a folder. In other browsers, changed files are meant to be saved as a zip file of at most 4 GB. Automatic tests run in Edge only. Firefox and Safari have not been tried.

The tests save copies in the private storage of the browser, because a person has to approve a folder on the disk. Try with a few files first and look at the result.

## Your files

The files are read and changed in the browser on your computer. A Content-Security-Policy stops the page and its workers from connecting anywhere, and the tests check that. Only the choice of light or dark mode is stored. Lists and copies that you save can contain patient data.

## Run

Put the files on any web server. There is no build step and nothing to install. On this computer: `node -e "import('./tests/edge.mjs').then(m => m.serve('.', 22200))"` and open `http://localhost:22200/`.

After a change in the files, run the tests. They say what `VERSION` in `sw.js` has to be, so that the page is updated for those who have already used it.

## Tests

```
node tests/run.mjs
node tests/bench.mjs 100000
```

The tests make invented files in `.work`, read them with this page and with the engine of DICOM Migrator for Windows, and compare every tag, message and changed file. They drive Microsoft Edge without a window. PowerShell 7 and the source of the Windows program in the folder next to this one are needed for the comparison.

Measured on 2026-12-28 with 100,000 files of about 1 KB on a SATA SSD, while the computer was heavily used by other programs: 126 and 133 seconds in the page, about 20 MB of memory in the page itself. The engine of the Windows program needed 189 seconds for the same files at that time. With 10,000 files it varied between 4 and 17 seconds from one run to the next, so these numbers only show that the page manages the amount, not which one is faster.

This program is not a medical device.

[Plan](PLAN.md) and [proposal for the bridge](BRIDGE.md), in Swedish.
