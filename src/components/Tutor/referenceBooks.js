// Optional publisher references, grouped by discipline. No book text, scans or question banks
// are stored here, sent to the model or represented as training data.
const book = (label, publisher, url, kind = 'Optional reference book') => ({ label, publisher, url, kind });
export const REFERENCE_BOOKS = {
  biology: [
    book('Objective NCERT at Your Fingertips: Biology', 'MTG', 'https://mtg.in/medical-entrance-exams/neet-exam-books/ncert-fingertips/objective-ncert-at-your-fingertips-biology/'),
    book("Trueman's Elementary Biology — Vol. 1", 'Trueman Book Company', 'https://www.truemanbooks.com/details/truemans-elementary-biology-vol-1-for-xi-and-neet-43.html'),
    book("Trueman's Elementary Biology — Vol. 2", 'Trueman Book Company', 'https://www.truemanbooks.com/details/truemans-elementary-biology-for-xii-and-neet-44.html'),
    book('NEET Biology reference collection', 'Cengage India', 'https://www.cengage.co.in/category/test-prep/print/neet/biology'),
  ],
  physics: [
    book('Concepts of Physics — H. C. Verma, Vol. 1', 'Bharati Bhawan', 'https://www.bharatibhawan.in/product.php?prod_id=168'),
    book('Concepts of Physics — H. C. Verma, Vol. 2', 'Bharati Bhawan', 'https://www.bharatibhawan.in/product.php?cat_id=12&menu=subject&prod_id=169&subject_id=18'),
    book('Understanding Physics: Mechanics — D. C. Pandey', 'Arihant', 'https://arihantbooks.com/products/understanding-physics-mechanics-volume-1-jee-main-advanced-2027-dc-pandey'),
    book('Understanding Physics: Electricity & Magnetism — D. C. Pandey', 'Arihant', 'https://arihantbooks.com/products/understanding-physics-electricity-magnetism-jee-main-advanced-2027-dc-pandey'),
  ],
  chemistry: [
    book('Modern Approach to Chemical Calculations — R. C. Mukerjee', 'Bharati Bhawan', 'https://www.bharatibhawan.in/product.php?prod_id=170'),
    book('Problems in Physical Chemistry — Narendra Avasthi (NEET)', 'Shri Balaji Publications', 'https://www.shribalajibooks.com/product/problems-in-physical-chemistry-for-neet/'),
    book('Problems in Physical Chemistry — Narendra Avasthi (JEE)', 'Shri Balaji Publications', 'https://www.shribalajibooks.com/product/problems-in-physical-chemistry-for-jee/'),
    book('Advanced Problems in Organic Chemistry — M. S. Chouhan', 'Shri Balaji Publications', 'https://www.shribalajibooks.com/product/advanced-problems-in-organic-chemistry-for-jee/'),
    book('Problems in Inorganic Chemistry — V. K. Jaiswal', 'Shri Balaji Publications', 'https://www.shribalajibooks.com/product/problems-in-inorganic-chemistry-for-jee/'),
    book('Chemistry reference collection — JEE Advanced', 'Cengage India', 'https://www.cengage.co.in/category/test-prep/print/jee-advanced/chemistry'),
  ],
  mathematics: [
    book('R. D. Sharma Mathematics (school / objective series)', 'Dhanpat Rai', 'https://dhanpatrai.com/books.php'),
    book('Mathematics for JEE Advanced — G. Tewani series', 'Cengage India', 'https://www.cengage.co.in/category/test-prep/print/jee-advanced/mathematics'),
    book('Objective NCERT at Your Fingertips: Mathematics', 'MTG', 'https://mtg.in/engineering-entrance-exams/jee-exam-books-main-and-advanced/objective-ncert-at-your-fingertips-mathematics/'),
  ],
};
export function getReferenceBooks(question, subject, topicId) {
  const q = String(question || '').slice(0, 4000);
  // Known topics take precision over a general subject setting. For general
  // questions use a fixed academic keyword match, never an external query.
  const known = {
    photosynthesis:'biology', prokaryotic:'biology', membrane:'biology', 'cell-cycle':'biology', dna:'biology',
    respiration:'biology', mitochondria:'biology', cells:'biology', curriculum:'biology', newton:'physics', circuit:'physics',
    quadratic:'mathematics', chemical:'chemistry', atom:'chemistry',
  }[topicId];
  const selected = REFERENCE_BOOKS[subject] ? subject : known ||
    (/\b(?:calculus|trigonometry|differentiation|integration|polynomial|geometry|algebra|mathematics|probability)\b/i.test(q) ? 'mathematics' :
     /\b(?:organic|inorganic|chemical|chemistry|mole concept|acid|base|equilibrium|thermochemistry)\b/i.test(q) ? 'chemistry' :
     /\b(?:physics|kinematics|electrostatics|gravitation|optics|thermodynamics|momentum|mechanics)\b/i.test(q) ? 'physics' :
     /\b(?:biology|genetics|organism|plant|animal|human physiology|ecology|evolution)\b/i.test(q) ? 'biology' : null);
  return REFERENCE_BOOKS[selected] || [];
}
