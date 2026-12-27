import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import LocalTrackerDemo, { simulateTrackerReport } from '../LocalTrackerDemo';

test('synthetic demo produces labelled estimates without a camera or a student', () => {
  const r = simulateTrackerReport();
  expect(r.trackedSeconds).toBe(20);
  expect(r.screenFacing.seconds).toBe(8);
  expect(r.lookingAway.seconds).toBe(4);
  expect(r.faceAbsent.seconds).toBe(3);
  expect(r.unknown.seconds).toBe(5);
  render(<LocalTrackerDemo />);
  expect(screen.getByText('AI tracker OFF.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Run simulated session' }));
  expect(screen.getByText(/SIMULATED DATA ONLY/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Reset simulation' }));
  expect(screen.queryByText(/SIMULATED DATA ONLY/)).toBeNull();
});