// Student-facing privacy text for the Face Tracker (English and Hindi).
//
// DRAFT – PENDING LEGAL REVIEW. This wording has NOT been reviewed or approved by a lawyer. It does not claim, and must
// not be read as claiming, that the feature complies with any law (for example the DPDP Act, 2023). It must not be shown
// as a finished consent notice. Nothing in this file switches the camera on: the camera, the consent form and the legal
// flags are controlled elsewhere and stay off (see docs/CAMERA_APPROVALS.md).
//
// POLICY_VERSION: the server compares this value with its own copy (api/_lib/consent.js) and refuses consent given for
// another version. It was moved from 'draft-0' to 'draft-1' because the wording changed in substance (new Hindi text and
// new statements about retention, withdrawal and limits). A consent saved for 'draft-0' therefore stops counting, which is
// the intended behaviour. No real consent exists yet (the form is hidden and the camera has never been on). If the wording
// changes again, change POLICY_VERSION here AND in api/_lib/consent.js together.

export const DRAFT_LABEL = 'DRAFT – PENDING LEGAL REVIEW';
export const POLICY_VERSION = 'draft-1';

export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
];

export const AGE_BANDS = [
  { value: '18plus', label: '18 or older' },
  { value: '13to17', label: '13 to 17' },
  { value: 'under13', label: 'Under 13' },
];

// Each language has the same sections in the same order. Text in [SQUARE BRACKETS] is a blank that someone with authority
// must fill in or confirm before this notice can be used. Nothing here promises a retention period that has not been decided.
export const CONSENT_DRAFT = {
  en: {
    title: 'Camera attention estimate: what you should know',
    status: `${DRAFT_LABEL}. This notice has not been checked by a lawyer.`,
    sections: [
      {
        id: 'now',
        heading: 'Right now',
        points: [
          'Right now this website does NOT use your camera. The camera feature is not switched on.',
          'You can watch every lecture without any camera. Saying no never stops you from studying.',
        ],
      },
      {
        id: 'purpose',
        heading: 'Why we would ask',
        points: [
          'To give you, and in a combined form the teachers, a rough idea of how many students were in front of the screen during a lecture, so that lectures can be improved.',
          'It is not a test. It is never used for marks, grades, ranking, attendance, punishment or discipline.',
        ],
      },
      {
        id: 'camera',
        heading: 'About the camera',
        points: [
          'The camera would turn on only after you press "Start camera tracking" and your browser asks and you allow it. It never turns on by itself.',
          'While it is on, a red "Camera is ON" sign is shown. You can press "Stop tracking" at any time and the camera turns off at once. It also turns off when you leave the lecture, close the tab, or withdraw your consent.',
        ],
      },
      {
        id: 'data',
        heading: 'What is worked out and what is kept',
        points: [
          'Your device looks at the camera picture only to work out simple things: is a face there, roughly which way it points, and is the picture too dark to tell.',
          'No photo, video, face shape or face data is saved or sent. Nobody is identified or named from a face. This is not face recognition.',
          'Only simple numbers are sent and kept: for example how many seconds a face was in view, and a list of the time ranges when it was. These are linked to your account.',
        ],
      },
      {
        id: 'retention',
        heading: 'How long it is kept',
        points: [
          '[HOW LONG THESE NUMBERS ARE KEPT: NOT DECIDED YET. The school and its legal adviser must fix a period.]',
          'Until a period is fixed, you can delete your camera-tracking numbers yourself on the page "My lecture attention estimates".',
        ],
      },
      {
        id: 'limits',
        heading: 'Limits of this estimate',
        points: [
          'Facing the screen does not prove that you are paying attention or learning. You may be thinking, taking notes, or looking away and still learning well.',
          'The estimate can be wrong in poor light, with glasses, or if your face is partly hidden. When it is not sure it says so, and that is never counted against you.',
        ],
      },
      {
        id: 'voluntary',
        heading: 'Your choice',
        points: [
          'Giving consent is your choice. Having an account or joining a course does not mean you agree.',
          'You can withdraw your consent at any time using "Withdraw my consent". The camera stops first, and nothing new is collected after that.',
          'If you are under 18, your choice alone is not enough. A parent or guardian must also agree, and that check does not exist yet, so camera tracking is not available for students under 18.',
        ],
      },
    ],
  },
  hi: {
    title: 'कैमरे से ध्यान का अनुमान: आपको क्या जानना चाहिए',
    status: `${DRAFT_LABEL}। इस सूचना को किसी वकील ने अभी नहीं जाँचा है।`,
    sections: [
      {
        id: 'now',
        heading: 'अभी की स्थिति',
        points: [
          'अभी यह वेबसाइट आपका कैमरा इस्तेमाल नहीं करती। कैमरे वाली सुविधा चालू नहीं है।',
          'आप बिना किसी कैमरे के हर लेक्चर देख सकते हैं। मना करने से आपकी पढ़ाई कभी नहीं रुकेगी।',
        ],
      },
      {
        id: 'purpose',
        heading: 'हम क्यों पूछेंगे',
        points: [
          'ताकि आपको, और सब छात्रों को मिलाकर शिक्षकों को, मोटा अंदाज़ा मिले कि लेक्चर के दौरान कितने छात्र स्क्रीन के सामने थे, और लेक्चर बेहतर बनाए जा सकें।',
          'यह कोई परीक्षा नहीं है। इसका इस्तेमाल अंकों, ग्रेड, रैंक, उपस्थिति, सज़ा या अनुशासन के लिए कभी नहीं होगा।',
        ],
      },
      {
        id: 'camera',
        heading: 'कैमरे के बारे में',
        points: [
          'कैमरा तभी चालू होगा जब आप "Start camera tracking" दबाएँगे, आपका ब्राउज़र पूछेगा और आप अनुमति देंगे। यह अपने आप कभी चालू नहीं होगा।',
          'चालू रहने पर लाल रंग का "Camera is ON" निशान दिखेगा। आप किसी भी समय "Stop tracking" दबा सकते हैं और कैमरा तुरंत बंद हो जाएगा। लेक्चर छोड़ने, टैब बंद करने या सहमति वापस लेने पर भी कैमरा बंद हो जाता है।',
        ],
      },
      {
        id: 'data',
        heading: 'क्या निकाला जाता है और क्या रखा जाता है',
        points: [
          'आपका अपना डिवाइस कैमरे की तस्वीर सिर्फ़ कुछ सीधी बातें जानने के लिए देखता है: चेहरा है या नहीं, मोटे तौर पर किधर है, और तस्वीर बहुत अंधेरी तो नहीं।',
          'कोई फ़ोटो, वीडियो, चेहरे की बनावट या चेहरे का डेटा सेव या भेजा नहीं जाता। चेहरे से किसी की पहचान या नाम नहीं निकाला जाता। यह फ़ेस रिकग्निशन नहीं है।',
          'सिर्फ़ साधारण संख्याएँ भेजी और रखी जाती हैं: जैसे चेहरा कितने सेकंड दिखा, और किन समय-अवधियों में दिखा। ये आपके खाते से जुड़ी होती हैं।',
        ],
      },
      {
        id: 'retention',
        heading: 'कितने समय तक रखा जाता है',
        points: [
          '[ये संख्याएँ कितने समय तक रखी जाएँगी: अभी तय नहीं हुआ है। स्कूल और उसके क़ानूनी सलाहकार को अवधि तय करनी होगी।]',
          'अवधि तय होने तक आप "My lecture attention estimates" पेज पर अपनी कैमरा-ट्रैकिंग की संख्याएँ खुद मिटा सकते हैं।',
        ],
      },
      {
        id: 'limits',
        heading: 'इस अनुमान की सीमाएँ',
        points: [
          'स्क्रीन की तरफ़ देखना यह साबित नहीं करता कि आप ध्यान दे रहे हैं या सीख रहे हैं। आप सोच रहे हों, नोट्स लिख रहे हों, या दूसरी तरफ़ देख रहे हों, फिर भी अच्छा सीख रहे हो सकते हैं।',
          'कम रोशनी में, चश्मे के साथ, या चेहरा आधा ढका होने पर अनुमान ग़लत हो सकता है। जब यह पक्का नहीं होता तो यही बताता है, और इसे आपके ख़िलाफ़ कभी नहीं गिना जाता।',
        ],
      },
      {
        id: 'voluntary',
        heading: 'आपका फ़ैसला',
        points: [
          'सहमति देना आपकी अपनी मर्ज़ी है। खाता होने या कोर्स में जुड़ने का मतलब सहमति नहीं है।',
          'आप किसी भी समय "Withdraw my consent" से अपनी सहमति वापस ले सकते हैं। पहले कैमरा बंद होता है, और उसके बाद कुछ भी नया इकट्ठा नहीं होता।',
          'अगर आप 18 साल से कम के हैं तो सिर्फ़ आपकी सहमति काफ़ी नहीं है। माता-पिता या अभिभावक की भी सहमति चाहिए, और वह जाँच अभी मौजूद नहीं है, इसलिए 18 से कम उम्र के छात्रों के लिए कैमरा ट्रैकिंग उपलब्ध नहीं है।',
        ],
      },
    ],
  },
};

// For the reviewing lawyer and the school. NOT shown to students. These are open questions, not answers; none is decided.
// The fuller list is in docs/LEGAL_READINESS_CHECKLIST.md.
export const LEGAL_OPEN_QUESTIONS = [
  'Is the school a Data Fiduciary, and does any exemption apply?',
  'Is on-device face detection (face position and head angle, no identity) biometric or sensitive personal data?',
  'Students under 18: is camera estimation permitted at all, and what counts as verifiable parental consent?',
  'How is age verified, and who verifies it?',
  'Is the wording, language and level of this notice acceptable (English and Hindi, plain language)?',
  'Is the purpose ("improving lectures", combined summaries) specific enough, and is any other use excluded?',
  'How long may the numbers be kept, and how is deletion proven?',
  'How long is a consent valid, and what must happen when the wording changes?',
  'What rights do a student and a guardian have (access, correction, deletion, complaint) and how are they handled?',
  'What is the breach-response duty, and who handles it?',
  'Which processors and which storage locations are involved, and is any data sent abroad?',
  'May combined summaries go to teachers or parents, and in what form?',
  'Who may read audit logs, and for how long are they kept?',
  'Is the vision model licence suitable for a paid, student-facing product with this use?',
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
  // Shown when the student pressed Start and the server (or the tab) said no. These are display texts only; the server decides.
  camera_disabled: 'Camera tracking is currently disabled by the administrator.',
  engagement_disabled: 'Camera tracking is currently disabled by the administrator.',
  not_eligible: 'Your account does not meet every condition for camera tracking yet, so tracking was not started.',
  tracking_revoked: 'Camera tracking is no longer available for this lecture (your consent or access has ended), so tracking was stopped.',
  tab_hidden: 'This tab was hidden, so the camera was not started. Press Start camera tracking again while this tab is in front.',
  ready: 'Nothing is running. You can start camera tracking when you choose; your browser will ask for camera permission only then.',
};

// Several reasons can apply at once. A reason that is implied by a stronger one is not shown next to it, so the list never contradicts itself.
const IMPLIED_BY = {
  consent_revoked: ['no_consent', 'consent_outdated', 'consent_expired'],
  consent_outdated: ['consent_expired'],
  no_consent: ['age_not_verified', 'guardian_not_verified'],
};
export function visibleReasons(reasons) {
  const list = [...new Set(Array.isArray(reasons) ? reasons.filter((r) => typeof r === 'string') : [])];
  const hidden = new Set(list.flatMap((r) => IMPLIED_BY[r] || []));
  return list.filter((r) => !hidden.has(r));
}
