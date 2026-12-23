# Paint by Numbers

[![Open Paint by Numbers](https://img.shields.io/badge/Open-Paint_by_Numbers-d81b4a?style=for-the-badge)](https://claude.ai/artifact/QsexWTBevetwbZ3WnnPN16)

[![Paint by Numbers: a photo shown half as a numbered outline and half filled with its 8 paint colors](browser/thumb.jpg)](https://claude.ai/artifact/QsexWTBevetwbZ3WnnPN16)

Turn a photo into a numbered outline, a filled color preview and a printable two-page PDF, or turn a collection of photos into a [personalized gift book](#gift-book) to print and spiral bind. Use it three ways: in the browser with nothing to install, in the local studio, or from the `pbn.py` command line. All three use the same image processing; the browser version runs a JavaScript port of it.

This is a standalone rebuild from a workflow description. The original script and example PDF were unavailable. The flags, image processing presets and page layout are new implementations.

![Filled preview](examples/studio.png)

![Numbered outline](examples/outline.png)

[Sample two-page PDF](examples/coast.pdf)

## Start locally

With Python 3.11 or 3.12 installed, open a terminal inside the cloned repository or extracted studio folder. The compiled interface is included.

macOS or Linux

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python server.py
```

Windows PowerShell

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe server.py
```

Open http://127.0.0.1:3000 in your browser. Press Ctrl+C in the terminal to stop. On subsequent runs only the server command is needed from the studio folder. The archive includes the compiled UI. Installing dependencies requires internet access. The running app works offline except for optional Amazon link imports.

## Use the studio

The studio opens with a generated coastal sample. Drop one JPEG or PNG anywhere or use Upload photo. The browser sends the photo to the local Python process on loopback. Uploads are never written to disk by the server. The last four conversions are held in memory until eviction or shutdown. Use one active tab. An expired result requires a new conversion.

- Start with 8 colors, Simple, minimum size 30 and US Letter. The two totals count used paints and connected regions. Color count is a target in automatic mode.
- Increase minimum size to merge small islands. Detail sets Gaussian blur and scales the area threshold. Simple uses a radius of 2.4 pixels and multiplier 1, Standard 1.7 and 0.5, Fine 0.65 and 0.22. Minimum area is the larger of 12 pixels and 0.7% of the image area times the multiplier times the squared slider fraction. Neighbors with a long shared edge and similar color are preferred.
- Choose a swatch and pick a color or paste one six-digit hex code. Paste 2 to 24 codes separated by commas or spaces to replace the whole palette in pot order. Click Apply. Unused pots retain their number and show a dashed ring. Select Automatic to release the palette.
- Drag to pan, use + or − to zoom and Fit to Page to recenter. At 100% each pixel of the conversion grid occupies one CSS pixel. Adjusting either darkness slider opens the outline.
- Print the downloaded two-page PDF at actual size using matching paper. The app turns the paper to fit the photo and reserves at least ¾ inch on the left. The first page is a vector outline with numbers. The second has the filled image and numbered legend. Printer drivers and physical pigments can change color or scaling.

## Import an Amazon paint set

[Mobile example with a simulated listing](examples/amazon-mobile.png)

1. Under **Palette**, select **Import Amazon paint set**. Paste the product URL for your paint set and select **Load listing**. Full product URLs and common Amazon share links are supported.
2. Select the image that shows your exact set’s color chart. Choose up to 24 colors and select **Suggest colors**. Suggestions are approximate. White backgrounds are skipped, and labels, caps, lighting and packaging can affect the results.
3. For numbered paints, use **Clear** and tap the swatches on the image in pot order, including any white paint. Tap a suggested pot to adjust it. You can also correct individual hex codes in the main palette editor after import.
4. Choose **Use palette** to apply 2–24 paints to the current photo. The filled preview and the PDF use the same custom palette. Unused pots keep their positions in the legend.

Some Amazon pages require an interactive browser or return an error. If no gallery loads, copy the Amazon chart image address into the link field, or paste, drop or upload a screenshot inside the import dialog. Local chart files stay in the browser. The link importer requests only Amazon pages and images, with no access to your Amazon account. Your painting photo is never sent to Amazon.

## Browser-only version

`browser/index.html` is a single-page version of the converter that runs entirely in the browser, with no Python server. It ports `pbn.convert` to JavaScript in a Web Worker: the same color picking, blur, island merging, outline tracing and number placement. It shows the numbered outline, the filled picture and a drag-to-compare view. You can tap areas to paint them in and save the two-page PDF or PNG images. Under Paints, Get colors from a screenshot reads a picture of a paint set's color chart. It finds solid swatches in reading order, or picks the main colors, and you can tap swatches to set or re-pick pots in order. Crop the screenshot to frame just the chart when product shots or text get picked up; pieces of one swatch split by a label or shading are joined back together. On phones the preview stays pinned above compact, tabbed settings. `browser/sample.jpg` is the photo it opens with, and `browser/thumb.jpg` and `browser/thumb-dark.jpg` are its cover images (1200×630) for light and dark mode. To try it locally, serve the folder with `python3 -m http.server` from inside `browser` and open the printed address.

The browser version is a multi-file Claude artifact. To update it, publish the contents of `browser/` with Claude's artifact tools, and update the `claude:search` meta tag in `index.html` when features change.

## Gift book

![A spiral-bound paint-by-numbers book with a half outlined, half painted cover](browser/book.jpg)

In the browser version, switch to **Gift book** to combine up to 30 photos in one book for a print shop. Each photo gets a full-page numbered outline and a color reference sheet. The cover is a collage of every painting, half outlined and half painted, or a single photo you choose. You can add a title, a personal message, painting tips, and a list of every paint with estimated amounts.

- **Page format:** US Letter landscape, bound along the top 11-inch edge, printed on one side. The top margin is 0.75 inch and the others are 0.5 inch, which leaves 10 × 7.25 inches for the painting.
- **Paintings:** Each photo is converted at its printed size. Areas too small or too thin for a small brush are merged, and numbers print at 6 points or larger. Lines and numbers are gray so paint covers them. Set colors, detail and smallest area for one painting or for all of them, drag to frame the photo, and tap anything that needs more detail. Outlines are smoothed so they follow the edges of objects instead of fur, grain and other texture. Shadows are opened up and soft colors are strengthened a little, so water stays blue and subjects stand out. Faces are found on your device and keep more detail automatically.
- **Paints:** All paintings share one numbered set by default. You can match a paint set you own, from hex codes or a screenshot of its chart, or give a painting its own set. The number of colors in each painting follows the size of the set: a painting can use every paint you add, and takes the closest match for each part of the photo. Pots for a painting's own set are tagged with the painting number, such as 3-1.
- **Export:** Save the complete book, separate color and grayscale files for cheaper printing, painting pages, reference sheets, the cover, the paint list, a one-page instruction sheet for the shop, or everything in one .zip.
- **Your photos** stay on your device. The book is kept in the browser's storage, so clearing site data deletes it.

Paint amounts and on-screen colors are estimates. Print one painting page and test your paints on it before you order the whole book.

People who open the shared Claude link can design a book, but only the artifact's owner and people in their organization can save files there. To save files elsewhere, serve `browser/` yourself as described above.

`browser/book.js` holds the editor, page layouts and exports, `browser/book.css` its styles, and `browser/book-worker.js` the print-size conversion and face finder. The screen preview and the PDF are drawn by the same layout code. To check an exported book's page size, margins, fonts, gray pages, number sizes, and that every number matches its reference color, install PyMuPDF and NumPy and run:

```sh
python verify_book.py paint-by-numbers-book.pdf
```

## Multiphoto books from the command line

Run from the studio directory using the virtual environment's Python. Substitute your own paths. On Windows use .\.venv\Scripts\python.exe instead of .venv/bin/python.

```sh
.venv/bin/python pbn.py first.jpg second.png --paper Tabloid --colors 12 --detail Standard --minimum 40 -o book.pdf
.venv/bin/python pbn.py public/Manarola.png --detail Standard --minimum 32 --line 39 --number 67 --palette 19343e,717136,ee683e,188ca0,4e79a1,ffb767,9bc4ed,fff1d5 -o coast.pdf
.venv/bin/python pbn.py --help
```

Each photo adds two pages. Colors range from 2 to 24. A supplied palette overrides the automatic count. Minimum is 1–100 and darkness is 0–100.

## Implementation and tests

The CLI and server use pbn.convert to generate a Result containing the pot raster, edge paths, interior distance-based labels, swatches and filled image. Both views use the same page layout as pbn.render. Downloads request the exact cached result ID and print settings. The browser debounces conversion by 300 ms, aborts superseded requests, checks versions and disables export while pending. Paper, darkness and navigation never call convert.

The web limit is 32 MiB per upload and 50 megapixels. EXIF orientation is applied, transparency is composited on white and the Original view uses a copy up to 2400 pixels on its long side. Conversion uses 1024 pixels on the long side. The smallest or thinnest regions can have very small labels. Increase minimum size or use Tabloid if needed. Browser and PDF font rasterization can vary slightly.

To rebuild from source use Node.js 22.12+ or Node.js 24 and run `npm ci` then `npm run build`. Restart the server after Python changes. Third-party notices for the compiled interface are in THIRD_PARTY.txt. Notices for the gift book's fonts and face finder are in browser/fonts/OFL.txt and browser/vendor/pico-LICENSE.txt.

To repeat browser verification with the virtual environment active, run these commands from studio.

```sh
python -m pip install playwright pymupdf
python -m playwright install chromium
python -m unittest test_amazon
python verify.py
```

The Amazon tests use a simulated listing and known swatches so tests do not require internet access. The browser test starts its own loopback server on an ephemeral port. Set PHOTO to a detailed JPEG path for an additional simplification test. Set OUTPUT to an existing folder to keep screenshots, test images and PDFs. Otherwise it uses a temporary directory.

## Contributing

This is a personal project, so pull requests aren't accepted. You're welcome to fork it.

## License

[MIT](LICENSE)
