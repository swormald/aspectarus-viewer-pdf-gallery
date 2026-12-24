# Aspectarus PDF database viewer

Shows `aspectarus.publications.v1` records as a gallery of tiles.

```js
import { renderPublicationGallery } from './src/viewer.js'; // and include src/style.css

renderPublicationGallery(container, { rows, onOpen });
```

- `rows`: the records to show.
- `onOpen(row)`: called when someone chooses a tile.

[Demo](https://swormald.github.io/aspectarus-viewer-pdf-db/)
