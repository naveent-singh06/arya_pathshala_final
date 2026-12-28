import biologyCurriculum from '../../data/neetBiologyCurriculum.json';
import cellTopics from '../../data/cellTopics.json';
import { getReferenceBooks, REFERENCE_BOOKS } from './referenceBooks';

// Vetted resource URLs, no remote requests. A Google search link uses only a fixed academic topic.
const ncert = { label: 'NCERT textbooks (first priority)', publisher: 'NCERT', kind: '1 · Read first', url: 'https://ncert.nic.in/textbook.php' };
const exemplar = { label: 'NCERT Exemplar Problems', publisher: 'NCERT', kind: '2 · Practice next', url: 'https://ncert.nic.in/exemplar-problems.php?ln=en' };
const phet = (slug, label) => ({ label, publisher: 'PhET · University of Colorado Boulder', kind: 'Interactive simulation', url: 'https://phet.colorado.edu/en/simulations/' + slug });
const openstax = (slug, label) => ({ label, publisher: 'OpenStax', kind: 'Illustrated reading', url: 'https://openstax.org/books/biology-2e/pages/' + slug });
const hhmi = (slug, label) => ({ label, publisher: 'HHMI BioInteractive', kind: 'Animation', url: 'https://www.biointeractive.org/classroom-resources/' + slug });
const topic = (id, title, match, visual, links) => ({ id, title, match, visual, links });

// Exact destinations checked against their publishers' official pages.
// The illustrations are simplified, original educational drawings.
export const TOPICS = [
  topic('mitochondria', 'Mitochondria', /\bmitochondri(?:a|on|al)\b/i, 'mitochondria', [openstax('4-3-eukaryotic-cells#:~:text=Mitochondria', 'Mitochondria structure and function'), openstax('7-3-oxidation-of-pyruvate-and-the-citric-acid-cycle','Citric acid cycle')]),
  topic('photosynthesis', 'Photosynthesis', /photosynth|प्रकाश\s*संश्लेषण/i, 'photosynthesis', [openstax('8-1-overview-of-photosynthesis','Photosynthesis overview'), hhmi('photosynthesis','Photosynthesis animation')]),
  topic('prokaryotic', 'Prokaryotic and eukaryotic cells', /\bprokaryot|\beukaryot|\bbacteri(?:a|al) cell|\bcell theory/i, 'cells', [openstax('4-2-prokaryotic-cells','Prokaryotic cells'), openstax('4-3-eukaryotic-cells','Eukaryotic cells')]),
  topic('membrane', 'Cell membrane and transport', /\b(?:cell membrane|plasma membrane|osmosis|diffusion|membrane transport)\b/i, 'membrane', [phet('membrane-transport','Explore membrane transport'), openstax('5-2-passive-transport','Diffusion and osmosis')]),
  topic('cell-cycle', 'Cell cycle and mitosis', /\b(?:cell cycle|cell division|mitosis|cytokinesis)\b/i, null, [openstax('10-2-the-cell-cycle','Cell cycle and mitosis')]),
  topic('dna', 'DNA structure', /\b(?:dna|nucleotide|double helix|base pairing)\b/i, 'dna', [hhmi('chemical-structure-dna','DNA structure animation'), openstax('14-2-dna-structure-and-sequencing','DNA structure reading')]),
  topic('respiration', 'Cellular respiration', /\b(?:cellular respiration|glycolysis|krebs cycle|citric acid cycle|oxidative phosphorylation)\b/i, null, [openstax('7-introduction','Cellular respiration chapter')]),
  topic('cells', 'Cell structure', /\b(?:plant cell|animal cell|cell structure|cell organelles|mitochondri[ao]n?|chloroplast|ribosome|nucleus|cytoplasm)\b|\bcell\s+(?:kya|ka|ke|ki|is|diagram)\b|\bwhat is (?:a |the )?cell\b|कोशिका/i, 'cells', [openstax('4-1-studying-cells','Studying cells and microscopes'), openstax('4-3-eukaryotic-cells','Cell structures')]),
  topic('newton', 'Forces and motion', /\b(?:newton|force and motion|inertia|friction|acceleration)\b/i, null, [phet('forces-and-motion-basics','Forces and Motion: Basics')]),
  topic('atom', 'Atomic structure', /\b(?:atom|atomic structure|electron|proton|neutron|isotope)\b/i, 'atom', [phet('build-an-atom','Build an Atom')]),
  topic('quadratic', 'Quadratic equations', /\b(?:quadratic|parabola|discriminant)\b|x\s*(?:\^2|²)/i, 'quadratic', [phet('graphing-quadratics','Graphing Quadratics')]),
  topic('chemical', 'Balancing chemical equations', /\b(?:balance|balancing|balanced)\b.*\b(?:chemical|equation|reaction)\b|\bchemical equation\b/i, null, [phet('balancing-chemical-equations','Balance chemical equations')]),
  topic('circuit', 'Electric circuits', /\b(?:ohm|electric circuit|resistance|electric current|series circuit|parallel circuit)\b/i, null, [phet('circuit-construction-kit-dc','Build a DC circuit')]),
];
const simLibrary = { label: 'Explore science and maths simulations', publisher: 'PhET · University of Colorado Boulder', kind: 'Simulation library', url: 'https://phet.colorado.edu/en/simulations/browse' };
const mathLibrary = { label: 'Maths lessons and practice', publisher: 'Khan Academy', kind: 'Lesson library', url: 'https://www.khanacademy.org/math' };

// A second, curriculum-based lookup covers the full local NEET Biology outline.
// We match known public labels, never transmit the learner's own words.
const normalizeTopic = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const curriculumLabels = [...new Set(biologyCurriculum.flatMap(ch => [ch.title, ...(ch.topics || cellTopics).map(t => t[0])]))]
  .filter(label => normalizeTopic(label).length >= 6)
  .sort((a,b) => b.length - a.length);
function curriculumMatch(q, subject) {
  if (!['general','biology'].includes(subject)) return null;
  const text = ' ' + normalizeTopic(q) + ' ';
  const title = curriculumLabels.find(label => text.includes(' ' + normalizeTopic(label) + ' '));
  return title ? { id: 'curriculum', title, visual: null, links: [] } : null;
}

export function getStudyResources(question, subject = 'general') {
  const q = String(question || '').slice(0, 4000);
  const matched = TOPICS.find(t => t.match.test(q)) || curriculumMatch(q, subject);
  if (matched) {
    const query = matched.title + ' education (site:ncert.nic.in OR site:phet.colorado.edu OR site:openstax.org OR site:biointeractive.org)';
    return { topic: matched, links: [ncert, exemplar, ...matched.links], books: getReferenceBooks(q, subject, matched.id), googleUrl: 'https://www.google.com/search?q=' + encodeURIComponent(query) };
  }
  return {
    topic: null,
    links: [ncert, exemplar, ...(subject === 'mathematics' ? [mathLibrary] : ['physics','chemistry','biology','general'].includes(subject) ? [simLibrary] : [])],
    books: getReferenceBooks(q, subject),
    googleUrl: null,
  };
}

// Providers sometimes omit the hyphen in the diagram fence language. Accept only these exact names.
export function isTutorDiagramLanguage(value) { return typeof value === 'string' && /^language-arya[-_]?diagram$/i.test(value); }

// Render only bounded text, never model-generated markup, URLs or styles.
export function parseTutorDiagram(raw) {
  if (typeof raw !== 'string' || raw.length > 3500) return null;
  try {
    const data = JSON.parse(raw);
    const valid = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max && !/[<>]|https?:\/\//i.test(s);
    if (!data || !valid(data.title, 100) || !['flow','compare'].includes(data.type)) return null;
    if (!Array.isArray(data.nodes) || data.nodes.length < 2 || data.nodes.length > 6) return null;
    const nodes = data.nodes.map(n => {
      if (!n || !valid(n.label, 64) || !valid(n.detail, 160)) throw new Error('bad node');
      return { label: n.label.trim(), detail: n.detail.trim() };
    });
    return { title: data.title.trim(), type: data.type, nodes };
  } catch { return null; }
}
const allowedLinks = new Set([ncert.url, exemplar.url, simLibrary.url, mathLibrary.url, ...TOPICS.flatMap(t => t.links.map(r => r.url)), ...Object.values(REFERENCE_BOOKS).flatMap(books => books.map(b => b.url))]);
export function isTrustedStudyUrl(url) { return typeof url === 'string' && allowedLinks.has(url); }
