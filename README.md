# DICOM Migrator for the web

**[Open the page](https://timpan8.github.io/DICOM-Migrator-Web/)**

The same program as [DICOM Migrator for Windows](https://github.com/timpan8/DICOM-Migrator), in the browser. It finds broken files, puts clinic names in order, changes tags in copies, repairs files, unpacks archives, sorts images into folders and saves lists.

Everything happens on your computer. Nothing is uploaded, and the original files are never changed.

## The pages

| Page | |
|---|---|
| **Scan** | Quick check reads the tags of every file. Full check reads all of every file. A new scan only reads new and changed files. |
| **Clinics** | Links different spellings of the same clinic. |
| **Change tags** | Writes the clinic names in the files, changes other tags, or takes new values from a CSV list. Starts with a test run and saves copies. |
| **Send** | Looks like in the Windows program, but **does not work yet**. |
| **Verify** | A report of what is done and what is left. Comparing with the PACS **does not work yet**. |
| **Problem files** | Broken files, duplicates, files with the same ID but different content, and files that are not DICOM. |
| **Repair files** | Adds a missing file header or .dcm, in copies. |
| **Unpack archives** | Unpacks zip files to a new folder and scans the images. |
| **View and edit tags** | Shows the tags of one or many files and changes them in copies. |
| **Sort into folders** | Copies images to folders that are built from the tags. |
| **Export** | Any tags, studies, clinic names and problems to Excel, CSV or JSON. |
| **Log**, **Settings** | The settings file is the same as in the Windows program. |

## What it does not do

- **It cannot send to a PACS or compare with one.** A browser cannot speak DICOM over the network. That needs a small local program, the bridge, which is planned but not built yet.
- It never moves, deletes or overwrites files.
- It does not remember a scan or the log when the tab is closed. Settings and clinic links can be saved to a file.
- It is not made for archives with millions of files.

Use the Windows program for sending and for large archives.

## Browsers

Chrome and Edge can save to a folder. In other browsers, changed files are meant to be saved as a zip file of at most 4 GB. Automatic tests run in Edge only. Firefox and Safari have not been tried.

The tests save copies in the private storage of the browser, because a person has to approve a folder on the disk. Try with a few files first and look at the result.

## Your files

The files are read and changed in the browser on your computer. A Content-Security-Policy stops the page and its workers from connecting anywhere, and the tests check that. Only the theme and the access mode are stored in the browser. The log does not hold patient names, but it holds file names. Lists and copies that you save can contain patient data.

## Run

Put the files on any web server. There is no build step and nothing to install. On this computer: `node -e "import('./tests/edge.mjs').then(m => m.serve('.', 22200))"` and open `http://localhost:22200/`.

After a change in the files, run the tests. They say what `VERSION` in `sw.js` has to be, so that the page is updated for those who have already used it.

## Tests

```
node tests/run.mjs
node tests/bench.mjs 100000
```

The tests make invented files in `.work`, read them with this page and with the engine of DICOM Migrator for Windows, and compare every tag, message, changed file, repaired file and list. Then they go through the pages in Microsoft Edge without a window. Sending is tested with a bridge that only pretends. PowerShell 7 and the source of the Windows program in the folder next to this one are needed for the comparison.

An earlier version read 100,000 files of about 1 KB in 126 and 133 seconds on a SATA SSD, while the computer was heavily used by other programs. The speed has not been measured on a computer that is free.

This program is not a medical device.

[Plan](PLAN.md) and [proposal for the bridge](BRIDGE.md), in Swedish.
