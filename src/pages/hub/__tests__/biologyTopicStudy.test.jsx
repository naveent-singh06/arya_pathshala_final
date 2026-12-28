import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import BiologyTopicStudy from '../BiologyTopicStudy';
import { streamTutorReply } from '../../../components/Tutor/tutorApi';

jest.mock('../../../components/Tutor/MarkdownContent', () => ({__esModule:true, default: ({text}) => <div>{text}</div>}));
jest.mock('../../../components/Tutor/StudyExtras', () => ({TopicIllustration: ({title}) => <img alt={title}/>}));
jest.mock('../../../components/Tutor/tutorApi', () => ({streamTutorReply:jest.fn()}));

const user = {uid:'test',getIdToken:()=>Promise.resolve('example')};
test('mitochondria shows instant notes and labelled image without a model request', () => {
  render(<MemoryRouter><BiologyTopicStudy topic={{id:'1',title:'Mitochondria and ATP production'}} chapter={{title:'Cell: The Unit of Life',grade:11}} user={user}/></MemoryRouter>);
  expect(screen.getByRole('img',{name:'Mitochondrion'})).toBeInTheDocument();
  expect(screen.getByText(/Mitochondria are double-membrane/)).toBeInTheDocument();
  expect(streamTutorReply).not.toHaveBeenCalled();
});
test('other topics generate their own notes with the exact title and class', async()=>{
  streamTutorReply.mockImplementation(async function* () { yield {type:'delta',text:'Topic-specific revision notes.'}; yield {type:'done'}; });
  render(<MemoryRouter><BiologyTopicStudy topic={{id:'2',title:'Taxonomy and systematics'}} chapter={{title:'The Living World',grade:11}} user={user}/></MemoryRouter>);
  await waitFor(()=>expect(screen.getByText('Topic-specific revision notes.')).toBeInTheDocument());
  expect(streamTutorReply.mock.calls[0][0].messages[0].content).toContain('exact topic: Taxonomy and systematics');
  expect(streamTutorReply.mock.calls[0][0].classLevel).toBe('neet');
});
