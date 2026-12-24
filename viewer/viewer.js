const FORMAT = 'aspectarus.publications.v1';
const PAGE = 48; // tiles added at a time

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function shortCitation({ author_citation, year }) {
  const [first, ...others] = author_citation.split(',');
  return [first && first.replace(/\.$/, '') + (others.length ? ' et al.' : ''), year].filter(Boolean).join(' · ');
}

// Shows publications as tiles. onSelect receives the id of the one that was chosen.
export function mount(container, { data, selected, onSelect }) {
  const list = element('ul', 'publication-list');
  list.setAttribute('aria-label', 'Publications');
  const count = element('p');
  count.setAttribute('role', 'status');
  const more = element('button', 'publication-gallery__more', 'Show more');
  more.type = 'button';

  let papers;
  let tiles; // id -> button, for the tiles shown so far

  const tile = (paper) => {
    const button = element(
      'button',
      'publication-tile',
      element('strong', '', paper.title),
      element('small', '', [shortCitation(paper), paper.journal].filter(Boolean).join(' · ')),
    );
    button.type = 'button';
    if (paper.pdf_asset) button.append(element('small', 'publication-tile__badge', 'Read here'));
    button.addEventListener('click', () => {
      selected = paper.id;
      highlight();
      onSelect?.(paper.id);
    });
    tiles.set(paper.id, button);
    return element('li', '', button);
  };

  const highlight = () => {
    for (const [id, button] of tiles) {
      if (id === selected) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
  };

  // Shows tiles up to a total, rounded up to whole pages.
  const showUpTo = (total) => {
    const end = Math.ceil(total / PAGE) * PAGE;
    list.append(...papers.slice(tiles.size, end).map(tile));
    more.hidden = tiles.size === papers.length;
    count.textContent = papers.length
      ? `${tiles.size.toLocaleString('en')} of ${papers.length.toLocaleString('en')} publications`
      : 'No publications found.';
    highlight();
  };

  const showData = () => {
    papers = data.filter(({ format }) => format === FORMAT).flatMap(({ records }) => records)
      .sort((a, b) => Boolean(b.pdf_asset) - Boolean(a.pdf_asset)); // Papers that can be read here come first.
    tiles = new Map();
    list.replaceChildren();
    showUpTo(PAGE);
  };

  const revealSelected = () => {
    const index = papers.findIndex(({ id }) => id === selected);
    if (index >= tiles.size) showUpTo(index + 1);
    tiles.get(selected)?.scrollIntoView({ block: 'nearest' });
  };

  more.addEventListener('click', () => {
    const next = papers[tiles.size].id;
    showUpTo(tiles.size + PAGE);
    tiles.get(next).focus({ preventScroll: true });
  });

  showData();
  const gallery = element('div', 'publication-gallery', list, element('div', 'publication-gallery__footer', count, more));
  container.replaceChildren(gallery);
  revealSelected();

  return {
    update(changes) {
      const moved = 'selected' in changes && changes.selected !== selected;
      if (moved) selected = changes.selected;
      if ('data' in changes) {
        data = changes.data;
        showData();
        gallery.scrollTop = 0;
      }
      if (moved) {
        highlight();
        revealSelected();
      }
    },
  };
}
