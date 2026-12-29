# DICOM Migrator for the web

**[Open the page](https://timpan8.github.io/DICOM-Migrator-Web/)**

The same program as [DICOM Migrator for Windows](https://github.com/timpan8/DICOM-Migrator), in the browser. It finds broken files, puts clinic names in order, changes tags in copies, repairs files, unpacks archives, sorts images into folders and saves lists. At the end it makes one folder with everything.

Everything happens on your computer. Nothing is uploaded, and the original files are never changed.

Drop a folder on the page, or choose it. Then the page always shows the next step. The next time you can open the folder again and go on where you stopped.

## The pages

| Page | |
|---|---|
| **Overview** | What is in the folder, and the next step. A new scan only reads new and changed files. |
| **Clinics** | Links different spellings of the same clinic. Every suggestion has a reason, and only those that are certain are ticked. |
| **Change tags** | Writes the clinic names in the files, changes other tags, or takes new values from a CSV list. Shows what will change and saves copies. A copy is always made from the original with all changes, so a clinic that is changed later reaches it too. Warns when different patients would get the same patient ID. |
| **Finish** | Makes one folder with everything: the corrected copies, and the originals of the rest. Shows what is left out and saves a report. |
| **Problem files** | Broken files, duplicates, files with the same ID but different content, images that were not complete when they were sent, and files that are not DICOM. |
| **Repair files** | Adds a missing file header or .dcm, in copies. |
| **Unpack archives** | Unpacks zip files to a new folder and scans the images. |
| **View and edit tags** | Shows the tags of one or many files and changes them in copies. |
| **Sort into folders** | Copies images to folders that are built from the tags. |
| **Export** | Any tags, studies, clinic names and problems to Excel, CSV or JSON. |
| **Log**, **Settings** | Quick check reads the tags of every file, full check reads all of it. The settings file is the same as in the Windows program. |

## What it does not do

- **It cannot send to a PACS or compare with one.** A browser cannot speak DICOM over the network. That needs a small local program, the bridge, which is planned but not built yet. The pages Send and Verify are hidden until then.
- It never moves, deletes or overwrites files.
- It is not made for archives with millions of files.

Use the Windows program for sending and for large archives.

## Browsers

Chrome and Edge can save to a folder. In other browsers, changed files are meant to be saved as a zip file of at most 4 GB. Automatic tests run in Edge only. Firefox and Safari have not been tried.

The tests save copies in the private storage of the browser, because a person has to approve a folder on the disk. Try with a few files first and look at the result.

## Your files

The files are read and changed in the browser on your computer. A Content-Security-Policy stops the page and its workers from connecting anywhere, and the tests check that. The browser remembers the settings, the clinic names and which folders were opened. **Forget everything** in Settings removes that.

The work is saved in the work folder, never in the browser, because it contains patient data:

- `DICOM-Migrator-session-….gz`: the scan and all corrections, so that you can go on the next time. Works in the same browser on the same computer
- `Copies - changes.csv`: old and new values of every copy
- `DICOM-Migrator-log.txt`: the log. It does not hold patient names, but it holds file names

These files are not removed by the page. Delete them yourself when the work is finished. Other browsers than Chrome and Edge only remember the settings and the clinic names.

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
