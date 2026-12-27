import { ownCameraCheckAllowed, requestPrivatePreview, listPrivatePreviewDevices } from '../cameraAdapter';

test('private preview is development and loopback only', () => {
  expect(ownCameraCheckAllowed('localhost', 'development')).toBe(true);
  expect(ownCameraCheckAllowed('127.0.0.1', 'development')).toBe(true);
  expect(ownCameraCheckAllowed('localhost', 'production')).toBe(false);
  expect(ownCameraCheckAllowed('localhost', 'test')).toBe(false);
  expect(ownCameraCheckAllowed('arya.example.com', 'development')).toBe(false);
});

test('shipped/test build cannot request or enumerate cameras even with consent', async () => {
  await expect(requestPrivatePreview({consent: true})).rejects.toThrow('Private preview unavailable');
  await expect(requestPrivatePreview({consent: false})).rejects.toThrow('Private preview unavailable');
  await expect(listPrivatePreviewDevices()).resolves.toEqual([]);
});