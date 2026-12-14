// Student-facing privacy text for the Face Tracker. DRAFT: this wording has NOT been reviewed by a lawyer and
// must not be shown as a finished consent notice. If the wording changes, change POLICY_VERSION too, so
// consent given for the old wording stops counting (the server compares this value).

export const POLICY_VERSION = 'draft-0';

export const AGE_BANDS = [
  { value: '18plus', label: '18 or older' },
  { value: '13to17', label: '13 to 17' },
  { value: 'under13', label: 'Under 13' },
];

export const PRIVACY_POINTS = [
  'Right now this website does NOT use your camera. The camera feature is not switched on.',
  'If it is ever switched on, it will ask your permission first, and you can stop it at any time.',
  'No photos, videos or face data would be uploaded or saved. Only simple counts, such as minutes watched, would be kept.',
  'Being in front of the camera does not prove that you are paying attention or learning, so it will never be used to punish you or take away marks or attendance.',
  'Students under 18 would need a parent or guardian to agree, and that check does not exist yet.',
  'You can withdraw your choice at any time.',
];

export const GUARDIAN_TEXT = {
  not_started: 'Not started',
  not_required: 'Not needed (18 or older)',
  pending: 'Waiting for verification',
  verified: 'Verified',
  rejected: 'Not accepted',
  withdrawn: 'Withdrawn',
};

export const REASON_TEXT = {
  not_available: 'Camera tracking is not available for this lecture.',
  not_entitled: 'Your account does not have paid access to this feature. Please contact the school.',
  monitoring_off: 'Monitoring is switched off for this lecture.',
  no_consent: 'No consent has been given.',
  consent_revoked: 'You withdrew your consent.',
  consent_outdated: 'The privacy notice changed, so consent must be given again.',
  age_not_verified: 'Age has not been verified.',
  guardian_not_verified: 'A parent or guardian has not agreed.',
  consent_expired: 'Your consent has expired and must be given again.',
  guardian_expired: 'The parent or guardian approval has expired.',
  minor_tracking_not_permitted: 'Camera tracking is not available for students under 18.',
  workflow_unavailable: 'The safeguards needed for camera tracking are not ready yet.',
  window_not_set: 'Camera tracking has not been opened for this lecture.',
  window_closed: 'The period for camera tracking on this lecture has ended.',
  unavailable: 'Tracking status could not be checked, so tracking stays off.',
};
