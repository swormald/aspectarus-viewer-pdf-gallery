# Aspectarus PDF gallery

Shows `aspectarus.publications.v1` records as a gallery of tiles.
[Demo](https://swormald.github.io/aspectarus-viewer-pdf-gallery/)

Tiles appear 48 at a time. "Read here" marks papers whose PDF is stored in the db.

- `manifest.json`: names the viewer and the format it accepts.
- `viewer/viewer.js`: the viewer, an ES module that exports `mount(container, { data, selected, onSelect })`.
- `viewer/index.html`: the demo.

There is no build step. Serve the repo with any static file server and open `/viewer/`.

## License

[GPL-3.0](LICENSE). A repo that copies this code must use the same license.
