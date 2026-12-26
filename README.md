# Aspectarus PDF gallery

Shows `aspectarus.publications.v1` records as sheets on a wall. Drag or use the arrow keys to move along it, and scroll or
pinch to zoom from the whole library to one page. Clicking a sheet selects the paper and flies to it.
[Open in Aspectarus](https://swormald.github.io/aspectarus/?repo=https%3A%2F%2Fgithub.com%2Fswormald%2Faspectarus-viewer-pdf-gallery)

It has three viewers, which share a module and differ in the shape of the wall:

| Viewer | Wall |
|---|---|
| `wall` | Gently curved. Zoomed out, it shows the whole library |
| `columns` | Endless in every direction, with columns that trail behind as it moves |
| `room` | The inside of a ring, endless to the left and right |

Papers whose PDF is stored in the db are in the middle, and show their first page close up. The others show a title page,
because publishers don't let other pages load their PDFs. Zoomed in all the way, the paper in the middle is selected.
The view is reported as `{ zoom, x, y }`.

- `manifest.json`: names the viewers and the format they accept.
- `references.json`: links them, so Aspectarus can swap between them.
- `viewer/viewer.js`: the module, which exports `mount(container, { data, selected, view, onSelect, onView })`.
- `viewer/wall.css`, `viewer/columns.css`, `viewer/room.css`: name the shape of each viewer in `--shape`.
- `viewer/wall.jpg`, `viewer/columns.jpg`, `viewer/room.jpg`: their previews.

There is no build step. To see a change, open the repo in Aspectarus: [Try it locally](https://github.com/swormald/aspectarus#try-it-locally).

PDF pages are drawn by [PDF.js](https://mozilla.github.io/pdf.js/) (Apache-2.0), loaded from jsDelivr. In the previews,
the pages are from the papers listed in
[the publications db](https://github.com/swormald/aspectarus-db-longevity-publications#pdfs), licensed CC BY 4.0.

## License

[GPL-3.0](LICENSE). A repo that copies this code must use the same license. Third-party material keeps its own license, as listed above.
