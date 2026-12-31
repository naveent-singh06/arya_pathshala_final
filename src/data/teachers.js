// To add a teacher later, append an object here and
// point a subject at it in courses.js. No page needs to change.
//
// When `photo` is null, pages show a
// clean initials avatar. When a photo is available, set `photo` to its URL.
// `bioIsPlaceholder` makes the profile page say the full introduction is still to come.
export const TEACHERS = [
  {
    id: 'navneet-bhaiya',
    name: 'Navneet Bhaiya',
    subject: 'Mathematics',
    accent: 'maths',
    photo: '/assets/Navneet_Bhaiya_Profile.png',
    intro: 'Teaches Mathematics for Class 9 and Class 10 at Arya Pathshala.',
    bioIsPlaceholder: true,
  },
  {
    id: 'pavan-bhaiya',
    name: 'Pavan Bhaiya',
    subject: 'English',
    accent: 'english',
    photo: '/assets/Pavan_Bhaiya_Profile.png',
    intro: 'Teaches English for Class 9 and Class 10 at Arya Pathshala.',
    bioIsPlaceholder: true,
  },
  {
    id: 'soni',
    name: 'Soni',
    subject: 'Social Science',
    accent: 'brand',
    photo: '/assets/Soni_Profile.png',
    intro: 'Teaches Social Science for Class 9 and Class 10 at Arya Pathshala.',
    bioIsPlaceholder: true,
  },
  {
    id: 'prem-bhaiya',
    name: 'Prem Bhaiya',
    subject: 'Science',
    accent: 'science',
    photo: '/assets/Prem_Raj_Profile.png',
    intro: 'Teaches Science for Class 9 and Class 10, and Biology for NEET.',
    bioIsPlaceholder: true,
  },
];

export const getTeacher = (id) => TEACHERS.find((t) => t.id === id) || null;

/** "Navneet Bhaiya" -> "NB" (used by the avatar placeholder). */
export function initials(name) {
  return String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}
