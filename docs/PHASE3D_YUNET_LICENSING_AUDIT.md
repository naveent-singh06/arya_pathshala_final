# Phase 3D - YuNet fallback: licensing and suitability audit

Date: 2026-12-02. Research and documentation only. No model file was downloaded, nothing was bundled, no application
code, model gate, Firebase, Vercel or environment setting was changed, the camera was not requested. This is a technical
review, **not legal advice**. Companion to `PHASE3D_MODEL_LICENSING_AUDIT.md`.

Labels used below: **[VERIFIED]** = read on the named page this session; **[MIRROR]** = read on a mirror/secondary host,
re-check at the original; **[ASSUMPTION]** = my inference, not established by a source; **[NOT FOUND]**.

Tool limits: the fetch tool returns short excerpts through a summarising model (quotes are capped), and direct fetches
of github.com and the WIDER FACE homepage were refused by the sandbox allowlist. Most evidence is therefore from
Hugging Face mirrors and a Gitee mirror. Someone must re-read the originals in a normal browser.

## 1. Bottom line

1. **The code/weights licence of the distributed YuNet file is clear: MIT** (OpenCV Zoo). [VERIFIED, mirror]
2. **The unresolved problem is upstream data, not the licence label.** YuNet is trained with the WIDER FACE dataset, which
   a Hugging Face dataset card lists as **CC BY-NC-ND 4.0** [MIRROR], and the training repo says its landmark/box labels
   "come from SCRFD" [VERIFIED, mirror] - SCRFD is part of InsightFace, whose README says annotated training data and
   models trained with them are "non-commercial research purposes only" [from the earlier audit, secondary read].
   Whether those terms reach the released weights is a legal question nobody has answered in writing. dlib's author
   treated the same kind of situation (non-commercial dataset) as a bar to commercial use of weights.
3. **Technically** YuNet gives presence (box + score) and 5 landmark points. That supports presence detection well and
   only *very coarse* left/right turn estimates. It cannot give pitch or eye direction.
4. **Verdict: not safe to adopt as the fallback yet.** It is cleaner than MediaPipe on "intended use" wording (none
   stated) but not cleaner on provenance. Needs a lawyer's view and ideally written confirmation from the authors
   (Shiqi Yu / OpenCV) before use in a paid product.

## 2. Source repository and exact weight licence

| Item | Finding | Status |
|---|---|---|
| Distribution used by OpenCV | OpenCV Zoo `models/face_detection_yunet`; `yunet.onnx` is "the upstream model, sourced from the libfacedetection.train repository"; also `face_detection_yunet_2023mar_int8bq.onnx` (block-quantised, `block_size=64`) | [MIRROR] huggingface.co/opencv/face_detection_yunet README |
| Licence of that directory | "All files in this directory are licensed under MIT License." | [MIRROR] same README |
| Third-party redistribution | pollen-robotics card: "License: mit", "MIT, following the upstream OpenCV Zoo", "Unmodified redistribution of face_detection_yunet_2023mar.onnx" | [MIRROR] huggingface.co/pollen-robotics/face_detection_yunet_2023mar |
| Copyright line | "Copyright (c) 2020 Shiqi Yu" (from the earlier audit's read of the zoo LICENSE) | [MIRROR, earlier] |
| Upstream training repo licence | `libfacedetection.train` page shows a "License" heading **with no licence text**; no commercial-use statement | [VERIFIED, mirror github.imc.re] - effectively [NOT FOUND] |
| Upstream inference library licence | Gitee mirror of `libfacedetection` shows "License: BSD-3-Clause"; says weights are embedded in `src/facedetectcnn-data.cpp` and links the OpenCV Zoo ONNX; **no separate weight licence stated** | [MIRROR] gitee.com/mirrors/libfacedetection |
| Paper | Wu, Peng, Yu (2023) "YuNet: A Tiny Millisecond-level Face Detector", Machine Intelligence Research 20(5):656-665; article CC BY 4.0; **software licence not stated in the paper**; training dataset not named in the retrieved text (evaluates on WIDER FACE validation) | [VERIFIED] link.springer.com/10.1007/s11633-023-1423-y |
| Exact upstream weight licence | The authors' own repo (libfacedetection.train) states none that we could read. The MIT label is applied by the OpenCV Zoo distribution. | Open point |

Attribution: MIT requires keeping the copyright and licence notice with copies [ASSUMPTION: standard MIT term, text not
re-read]. The README asks for a citation of the YuNet paper (academic courtesy, not a licence term) [VERIFIED, mirror].
Note: the README quotes two sets of accuracy numbers that disagree (0.834/0.824/0.708 vs 0.8844/0.8656/0.7503) [VERIFIED, mirror]; a minor documentation inconsistency.

## 3. WIDER FACE dataset terms

- Description: images "selected from the publicly available WIDER dataset"; 32,203 images, 393,703 faces; "Images are
  retrieved using search engines like Google and Bing." [VERIFIED: TensorFlow Datasets page and Hugging Face card;
  paper PDF confirms the search-engine sentence]
- Licence: Hugging Face dataset card lists **"cc-by-nc-nd-4.0"** (Creative Commons Attribution-NonCommercial-NoDerivatives
  4.0). [MIRROR - third party, may not match the authors' own statement]
- Official homepage (shuoyang1213.me/WIDERFACE) terms: **[NOT FOUND]** - fetch refused. The TensorFlow Datasets page
  shows no dataset licence and points to that homepage. The CVPR paper states no licence or copyright terms.
- Copyright in the underlying photographs: web-scraped; no statement that image owners licensed them. [ASSUMPTION from
  "retrieved using search engines"; not a legal finding]
- Consequence if the HF licence is accurate: the dataset itself is non-commercial and no-derivatives. Whether a
  *model trained on it* is a derivative or is bound by the dataset's terms is **unresolved** (jurisdiction-dependent; no
  source read answers it). Also unresolved: whether the YuNet authors had a separate right or permission.
- Label provenance: libfacedetection.train says "The labelv2 comes from SCRFD." [VERIFIED, mirror]. That ties YuNet training
  labels (including landmarks) to the InsightFace/SCRFD relabelling, whose upstream terms (non-commercial research for
  annotated data and models trained on it, per the earlier audit) are a further open question. [ASSUMPTION that the
  2023mar weights were trained with those labels - the README does not say which label set was used.]

## 4. Commercial and educational use

- Weights (as distributed): MIT permits commercial use on its face [ASSUMPTION: standard MIT meaning]; no intended-use,
  surveillance, age or educational restriction appears anywhere we read. [VERIFIED absence on the README and card; the
  authors' repo pages were not fully readable]
- Dataset: possibly non-commercial (section 3). Arya Pathshala is a **paid, commercial** service, so this matters even
  though the use is educational. "Educational" does not by itself make use non-commercial.
- No source read says classroom monitoring is permitted or prohibited for YuNet. Silence is not permission.

## 5. Presence detection without identity recognition

- YuNet is a detector: per face it outputs a box, a confidence score and 5 landmark points (eyes, nose tip, mouth
  corners). The training repo describes itself as "The training program for libfacedetection for face detection and
  5-landmark detection." [VERIFIED, mirror]; pollen-robotics card describes tensors for class score, objectness, box
  regression and 5-point landmarks, decoded by OpenCV `FaceDetectorYN` into 15 values + score. [MIRROR, paraphrased]
- It has no recognition/embedding head; the OpenCV Zoo ships face *recognition* (SFace) as a separate model. [ASSUMPTION
  from model structure and separate zoo entry; not a maker statement.] Nothing in our code would call a recognition model.
- Input: fixed 1x3x640x640 in the ONNX; OpenCV DNN adapts to the actual image size; detects faces about 10x10 to 300x300
  px. [MIRROR]
- Presence-only use therefore fits the "no identity, no embeddings, no stored images" preference. The 5 points are
  geometry of the face and are personal-data-adjacent; they would stay in memory only.

## 6. Can it support coarse head direction?

- Sources do **not** claim head-pose capability (the paper content read does not mention head pose). [VERIFIED absence]
- [ASSUMPTION - needs measurement] Left/right turn can be roughly inferred from where the nose tip sits between the eyes and
  how eye-to-eye distance shrinks, giving a coarse yaw proxy. Limits: five points are noisy, glasses/hair/beards and
  camera height skew them, there is no pitch (looking down at notes cannot be separated from looking at the screen), and no
  eye direction. Our existing rules treat doubtful readings as "not enough confidence", so a yaw-only path would
  report far more "unknown" and could only support "face roughly toward the screen" vs "head clearly turned".
- A separate landmark/pose model would be needed for anything better, and that brings back the licence questions
  of MediaPipe or similar. Not recommended to improvise one.

## 7. Restrictions, attribution and provenance - checklist

| # | Item | State |
|---|---|---|
| 1 | MIT notice kept with the weights; paper citation | Doable |
| 2 | Authors' own repo licence for `libfacedetection.train` and the weights | NOT FOUND |
| 3 | WIDER FACE official terms | NOT FOUND (HF mirror: CC BY-NC-ND 4.0) |
| 4 | Do dataset terms bind released weights (commercial paid service) | Unresolved legal question |
| 5 | SCRFD/InsightFace-derived labels and their non-commercial terms | Unresolved; which labels were used for the zoo weights is unknown |
| 6 | Photos in WIDER FACE scraped from the web, subjects' consent | Unknown; no statement |
| 7 | ONNX in the browser needs onnxruntime-web or OpenCV.js; their licences were not checked | Not checked |
| 8 | Fixed-shape ONNX and WASM performance on school laptops | Not measured |
| 9 | Data-protection basis for processing facial geometry of minors/adults (DPDP) | For privacy lawyer |

## 8. Recommended next steps (none taken)
1. Owner re-reads, in a normal browser: github.com/opencv/opencv_zoo (YuNet LICENSE and README), github.com/ShiqiYu/libfacedetection.train and libfacedetection (LICENSE), shuoyang1213.me/WIDERFACE (terms), and the SCRFD/InsightFace data terms.
2. Ask the YuNet authors (Shiqi Yu) / OpenCV in writing: may the released YuNet weights be used in a commercial, paid, consent-based
   educational service, and which dataset and labels trained the 2023mar weights?
3. Put the question to an Indian IP/privacy lawyer together with the MediaPipe "surveillance out of scope" question.
4. If YuNet is later approved, it can serve only presence plus a very coarse turn signal; plan the adapter per
   `PHASE3D_MODEL_LICENSING_AUDIT.md` section 7. Until then the model gate (`sha256: null`) stays closed.
5. A presence-only product (no facing/away) is the lowest-risk functional scope for either model.

## 9. Sources used
- https://huggingface.co/opencv/face_detection_yunet/blob/main/README.md (mirror of OpenCV Zoo README)
- https://huggingface.co/pollen-robotics/face_detection_yunet_2023mar (third-party redistribution card)
- https://github.imc.re/ShiqiYu/libfacedetection.train (mirror of the training repo)
- https://gitee.com/mirrors/libfacedetection (mirror of libfacedetection)
- https://link.springer.com/10.1007/s11633-023-1423-y (YuNet paper)
- https://huggingface.co/datasets/wider_face/blob/main/README.md (dataset card)
- https://www.tensorflow.org/datasets/catalog/wider_face
- https://mmlab.ie.cuhk.edu.hk/projects/WIDERFace/support/paper.pdf (WIDER FACE paper)
