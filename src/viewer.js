function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function shortCitation({ author_citation, year }) {
  const [first, ...others] = author_citation.split(',');
  return [first && first.replace(/\.$/, '') + (others.length ? ' et al.' : ''), year].filter(Boolean).join(' · ');
}

function tile(row, onOpen) {
  const button = element('button', null, 'publication-tile');
  button.type = 'button';
  button.append(element('strong', row.title), element('small', [shortCitation(row), row.journal].filter(Boolean).join(' · ')));
  if (row.pdf_asset) button.append(element('small', 'Read here', 'publication-tile__badge'));
  button.addEventListener('click', () => onOpen(row));
  return button;
}

// Shows aspectarus.publications.v1 records as tiles. onOpen receives the record that was chosen.
export function renderPublicationGallery(container, { rows, onOpen }) {
  const list = element('ul', null, 'publication-list');
  list.setAttribute('aria-label', 'Publications');
  for (const row of rows) {
    const item = element('li');
    item.append(tile(row, onOpen));
    list.append(item);
  }
  container.replaceChildren(list);
}
