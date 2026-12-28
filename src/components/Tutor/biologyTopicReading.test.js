import curriculum from '../../data/neetBiologyCurriculum.json';
import cellTopics from '../../data/cellTopics.json';
import { findBiologyTopic, topicReading, MITOCHONDRIA_NOTES } from './biologyTopicReading';
import { getStudyResources } from './studyResources';

test('mitochondria search returns its own notes, visual, section and book searches', () => {
  const row = findBiologyTopic('mitochondria');
  expect(row).toMatchObject({title:'Mitochondria and ATP production', grade:11});
  const reading = topicReading(row.title,row.chapter,row.grade);
  expect(reading.exactExtra).toBe(true);
  expect(reading.extra).toContain('4-3-eukaryotic-cells#:~:text=Mitochondria');
  expect(decodeURIComponent(reading.textbook)).toContain(row.title);
  expect(reading.books.every(b => decodeURIComponent(b.topicUrl).includes(row.title))).toBe(true);
  expect(MITOCHONDRIA_NOTES).toContain('Cristae'.toLowerCase());
  expect(getStudyResources('mitochondria','biology').topic.visual).toBe('mitochondria');
});

test('all 294 curriculum topics have topic-specific NCERT, illustrated and book search links', () => {
  const all=curriculum.flatMap(ch => (ch.topics || cellTopics).map(([title]) => ({...ch,title,chapter:ch.title})));
  expect(all).toHaveLength(294);
  for (const row of all) {
    const r=topicReading(row.title,row.chapter,row.grade);
    expect(r).not.toBeNull();
    expect(decodeURIComponent(r.textbook)).toContain(row.title);
    expect(r.exactExtra || decodeURIComponent(r.extra).includes(row.title)).toBe(true);
    expect(r.books.every(b=>decodeURIComponent(b.topicUrl).includes(row.title))).toBe(true);
  }
});
test('private or unknown text never becomes external search', () => {
  expect(topicReading('email abc@example.com')).toBeNull();
  const row=findBiologyTopic('mitochondria abc@example.com');
  expect(decodeURIComponent(topicReading(row.title,row.chapter,row.grade).textbook)).not.toContain('abc@example.com');
});
