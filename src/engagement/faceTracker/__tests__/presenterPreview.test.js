import { presenterPreviewAllowed, presenterConsentAuthorized, requestPresenterPreview, listPresenterPreviewDevices, ownCameraCheckAllowed } from '../cameraAdapter';

test('presenter self-view is restricted to the exact secure live origin', () => {
  expect(presenterPreviewAllowed('https://arya-pathshala-final.vercel.app', true)).toBe(true);
  expect(presenterPreviewAllowed('https://arya-pathshala-final.vercel.app', false)).toBe(false);
  expect(presenterPreviewAllowed('http://arya-pathshala-final.vercel.app', true)).toBe(false);
  expect(presenterPreviewAllowed('https://arya-pathshala-final.evil.example', true)).toBe(false);
  expect(presenterPreviewAllowed('https://different-preview.vercel.app', true)).toBe(false);
  expect(presenterConsentAuthorized(true, { admin: true })).toBe(true);
  expect(presenterConsentAuthorized(false, { admin: true })).toBe(false);
  expect(presenterConsentAuthorized(true, { admin: false })).toBe(false);
  expect(presenterConsentAuthorized(true, { admin: "true" })).toBe(false);
  expect(ownCameraCheckAllowed('arya-pathshala-final.vercel.app', 'production')).toBe(false);
});

test('untrusted origin cannot request a camera or inspect devices even with a presenters consent', async () => {
  const user = { getIdTokenResult: jest.fn() };
  await expect(requestPresenterPreview({ user, consent: true })).rejects.toThrow('Presenter self-view unavailable');
  await expect(listPresenterPreviewDevices({ user, consent: true, stream: {} })).resolves.toEqual([]);
  expect(user.getIdTokenResult).not.toHaveBeenCalled();
});
