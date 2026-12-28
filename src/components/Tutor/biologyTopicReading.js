import curriculum from '../../data/neetBiologyCurriculum.json';
import cellTopics from '../../data/cellTopics.json';
import { REFERENCE_BOOKS } from './referenceBooks';

const rows = curriculum.flatMap(ch => (ch.topics || cellTopics).map(([title]) => ({ title, chapter: ch.title, grade: ch.grade })));
const normalize = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function findBiologyTopic(text) {
  const q = ' ' + normalize(text) + ' ';
  return rows.slice().sort((a,b) => b.title.length - a.title.length).find(r => q.includes(' ' + normalize(r.title) + ' '))
    || (/\bmitochondri(?:a|on|al)\b/i.test(text) ? rows.find(r => r.title.startsWith('Mitochondria')) : null)
    || rows.find(r => {
      // A distinctive first word (e.g. ribosomes, meiosis) is a useful short query.
      const lead = normalize(r.title).split(' ')[0];
      return lead.length >= 6 && rows.filter(x => normalize(x.title).split(' ')[0] === lead).length === 1 && q.includes(' ' + lead + ' ');
    }) || null;
}
export const isMitochondria = title => /^mitochondri(?:a|on|al)\b/i.test(title || '');
const google = q => 'https://www.google.com/search?q=' + encodeURIComponent(q);
export function topicReading(title, chapter, grade) {
  const row = rows.find(r => normalize(r.title) === normalize(title) && (!chapter || normalize(r.chapter) === normalize(chapter)) && (!grade || r.grade === grade));
  // Only fixed public curriculum labels go into external topic queries.
  if (!row) return null;
  const search = row.title + ' ' + row.chapter;
  const books = REFERENCE_BOOKS.biology.filter(b => !b.label.includes('Vol.') || b.label.includes(row.grade === 11 ? 'Vol. 1' : 'Vol. 2'));
  return {
    row,
    textbook: google('site:ncert.nic.in/textbook ' + search + ' Class ' + row.grade + ' biology NCERT'),
    exemplar: isMitochondria(row.title) ? 'https://www.ncert.nic.in/pdf/publication/exemplarproblem/classXI/biology/keep408.pdf#page=2' : google('site:ncert.nic.in ' + search + ' exemplar biology'),
    extra: isMitochondria(row.title)
      ? 'https://openstax.org/books/biology-2e/pages/4-3-eukaryotic-cells#:~:text=Mitochondria'
      : google('site:openstax.org/books/biology-2e/pages ' + search),
    exactExtra: isMitochondria(row.title),
    books: books.map(b => ({ ...b, topicUrl: 'https://books.google.com/books?q=' + encodeURIComponent(b.label + ' ' + row.title) })),
  };
}
export const MITOCHONDRIA_NOTES = `Mitochondria are double-membrane organelles that convert energy from nutrients into ATP during aerobic respiration. Think of them as a cell's power station, but they do not create energy.

### Structure and function
- **Outer membrane:** surrounds the organelle.
- **Inner membrane:** folds into cristae, increasing the area for electron transport chains and ATP synthase.
- **Intermembrane space:** protons accumulate here during electron transport.
- **Matrix:** contains enzymes of the citric acid cycle, mitochondrial DNA and ribosomes.

### How ATP is formed
Pyruvate enters the mitochondrion → oxidation and citric acid cycle → electrons enter the respiratory chain → a proton gradient drives ATP synthase.

### NEET key points
- Mitochondria occur in most eukaryotic cells, including plant cells; mature mammalian red blood cells lack them.
- They have their own DNA and ribosomes but depend on the nucleus for most proteins.
- Glycolysis occurs in the cytosol, not the mitochondrial matrix.
- The inner membrane, not the outer membrane, is the major site of oxidative phosphorylation.

**Quick check:** Why are cristae folded? To increase the surface area available for oxidative phosphorylation.`;
