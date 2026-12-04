# AI Models & Licences

Phases 1–2 use **no ML models**. Engine dependencies: NumPy (BSD-3), OpenCV (Apache-2.0), Pillow (MIT-CMU), rawpy (MIT; bundles LibRaw LGPL-2.1/CDDL-1.0), pillow-heif was removed in Phase 10: its libheif links the GPL x265 encoder; HEIC/HEIF is decoded by macOS ImageIO instead. The LGPL components (FFmpeg in OpenCV) are dynamically linked and stay replaceable. Full review: docs/LICENCES.md.

Candidates to evaluate before Phase 3/4 (licence must permit commercial use + redistribution, offline, arm64):

| Purpose | Candidate | Licence notes |
|---|---|---|
| Face detection | OpenCV YuNet | Apache-2.0 (in OpenCV Zoo) — preferred |
| Face detection | SCRFD / RetinaFace (InsightFace) | Code MIT, **pretrained weights non-commercial** — avoid without permission |
| Face embeddings | OpenCV SFace | Apache-2.0 — preferred starting point; accuracy to benchmark |
| Face embeddings | ArcFace (InsightFace) | weights non-commercial — avoid |
| Image embeddings | OpenCLIP ViT-B/32 (LAION weights) | MIT code, weights broadly permissive — verify per checkpoint |
| Image embeddings | DINOv2 | Apache-2.0 — strong for near-duplicates |
| Landmarks / eyes | MediaPipe Face Landmarker | Apache-2.0 |
| Perceptual hashes | imagehash (BSD-2) or own implementation | — |

Runtime: ONNX Runtime with CoreML execution provider (verify per-op support), CPU fallback. No CUDA assumed.
Every installed model will be recorded in `model_versions` with version, licence and SHA-256.

## Phase 4 model comparison (measured 2026-12-04, MacBook M4 16 GB, Python 3.13, onnxruntime 1.32, OpenCV 5.1)

**Test data:** no wedding photos were available. Measured on 110 public-domain / CC-BY(-SA) images from Wikimedia Commons, kept outside git: 28 crowd and group photos (Indian weddings, events) at 1600 px long side, and 100 photos from 5 per-person categories. Results on real wedding photos may differ; Phase 9 should repeat this on the user's own photos.
Scripts (not in repo): `fetch.py` (licence-filtered download) and `bench.py` (detect / embed / speed / scene).

### Face detection (28 group photos)
No hand-labelled ground truth. A face counts as real when **both** the YuNet family and the SCRFD family found it (IoU > 0.3), which gives 669 faces, 338 of them under 32 px. This undercounts faces that only one family finds. In a visual check of the densest photo, plain YuNet missed many masked and small faces that SCRFD and tiled YuNet found.

| Detector | Recall vs consensus | Recall, faces < 32 px | Detections only it found | ms/img CPU | Size | Licence |
|---|---|---|---|---|---|---|
| YuNet, full image, score 0.6 | 0.91 | 0.87 | 54 | 37 | 0.23 MB | **MIT** (OpenCV Zoo; the handoff said Apache, but it is MIT) |
| YuNet, full + 2× upscaled 2×2 tiles, score 0.8 | 0.94 | 0.90 | 29 | 335 | 0.23 MB | MIT |
| YuNet tiled, score 0.6 | 1.00* | 1.00* | 257 (many false positives) | 335 | | |
| MediaPipe BlazeFace short-range | **0.005** | 0.00 | 1 | 4 | 0.23 MB | Apache-2.0 |
| SCRFD-10G at 640 (InsightFace) | 0.76 | 0.54 | 20 | 842 | 17 MB | weights **non-commercial** |
| SCRFD-10G at 1280 | 0.99 | 0.99 | 37 | 1414 | 17 MB | weights non-commercial |

\* biased by the consensus rule. MediaPipe short-range is only for selfie-distance faces and is unusable for group photos.

### Face embeddings (49 subject faces from 4 people, 301 same-person / 875 different-person pairs)
Which face is the category's subject was picked with ArcFace (the face that recurs in at least 4 photos of the folder), so **ArcFace numbers are optimistic by construction** and are a reference only.

| Model | AUC | Same-person mean / 5th pct | Different-person mean / 99th pct | Best threshold (accuracy) | TAR at FAR 1% / 0.1% | Size | Licence |
|---|---|---|---|---|---|---|---|
| **SFace** (128-D, cv2.FaceRecognizerSF) | 0.998 | 0.54 / 0.29 | 0.07 / 0.26 | 0.285 (98.4%) | 96.3% / 92.7% (thr 0.26 / 0.33) | 39 MB | Apache-2.0 |
| ArcFace w600k_r50 (buffalo_l) | 1.000 | 0.54 / 0.35 | 0.00 / 0.12 | 0.175 (100%) | 100% / 100% | 174 MB | non-commercial |

### Image (scene) embeddings (71 images; each image vs a cropped, shifted, brightness-changed copy of itself)
| Model | AUC | Near-dup 5th pct | Different-image 99th pct / max | ms/img CPU | Size | Licence |
|---|---|---|---|---|---|---|
| **DINOv2 ViT-S/14** (ONNX, CLS token) | 0.99995 | 0.89 | 0.66 / 0.90 | 57 | 88 MB | Apache-2.0 |
| OpenCLIP ViT-B/32 laion2b_s34b_b79k | 0.99988 | 0.89 | 0.68 / 0.91 | 51 (torch) | ~350 MB | MIT (code and weights) |
The near-duplicates are synthetic, so this only shows that both separate edits from different photos. It says nothing yet about drifting bursts.

### Speed and memory per inference (onnxruntime, 20 runs, median; separate processes)
| Model | CPU ms | CoreML EP ms | Peak RSS CPU / CoreML |
|---|---|---|---|
| YuNet 640² | 6.5 | 2.7 | 144 / 122 MB |
| SFace 112² | 9.0 | 18.2 | 206 / 281 MB |
| SCRFD 640² | 58 | 70 | 243 / 558 MB |
| ArcFace 112² | 52 | 3.9 | 441 / 1154 MB |
| DINOv2-S 224² | 62 | 188 | 284 / 821 MB |
For our models CoreML is slower or saves little, and uses more memory. **Use CPU.**

### Decision (confirmed by the user, 2026-12-04)
- Detection: **YuNet**, full image at 0.6 plus a 2×-upscaled tiled pass at 0.8, merged with NMS (~0.35 s/img CPU).
- Face embedding: **SFace**. Same person at cosine ≥ 0.36 ("strong"), different person below 0.26 (1% FAR), uncertain in between.
- Scene embedding: **DINOv2 ViT-S/14 ONNX** on CPU via onnxruntime (smaller than OpenCLIP, no torch).
- Rejected: MediaPipe (fails on group photos), InsightFace SCRFD/ArcFace (non-commercial weights; better accuracy, kept as a reference only).
- New engine dependency: `onnxruntime` (MIT, arm64 wheel for Python 3.13). Total model download ≈ 127 MB (0.23 + 39 + 88).

### Phase 4 implementation notes
- Registry: `engine/models.json` (pinned URLs, SHA-256, size, licence). The engine counts a model as installed only when its SHA-256 matches. `REQUIRED_MODELS` reads this registry, so the engine reports Ready only with all three models installed.
- Installation: Settings → AI Engine → Install models. The app downloads into `userData/models`, verifies each file and records it in `model_versions`. `PIXVANI_MODEL_SOURCE=<folder>` installs offline from local copies.
- In-app run on 126 public-domain photos (M4): faces + embeddings at about 0.56 s per photo (3 threads), 1,868 faces, 149 anonymous clusters. Synthetic bursts made from real crowd photos were grouped with their source photo even though pHash differs by up to 14/64, which hashes alone reject. **Follow-up fixes (same day):**
- The largest "person" cluster (63 faces in 38 unrelated photos) was a catch-all of real but unidentifiable faces: profiles, tilted, blurred (mean |yaw| 0.77 vs 0.35). A landmark-geometry filter would have deleted real faces (all 27 rejects in a 799-face check were real profiles), so faces are kept but only *identifiable* ones (≥ 28 px, score ≥ 0.75, |yaw| ≤ 0.6, |roll| ≤ 35°, eye distance ≥ 0.25 × face width) seed clusters or decide grouping. A person can also appear at most once per photo per cluster. Result: 149 → 85 clusters, catch-all gone.
- Crowds (≥ 8 significant faces): up to 15% of each frame's clear faces may be unmatched, as long as most faces match by identity **and** the scene similarity is ≥ 0.85. The 55-face crowd burst now keeps all 5 frames. Groups under 8 faces stay strict, so TC3 and TC4 are unchanged.
- **Still open:** a balloon pattern that looks frontal forms one 8-photo cluster in near-identical burst frames. That is indistinguishable from a real person standing still, so it is left visible; the user can ignore or relabel it.

### First real wedding folder (2026-12-04, user's private photos, not in the repo)
Sony DCIM folder `10060220`: 434 files (316 JPG + 118 ARW, every ARW has a JPEG twin), 11.5 GB. Full run 3.5 min on the M4. Faces take 413 ms per JPEG; RAW twins are skipped (they used to take ~27% of face time).
- Visual review of 42 groups: **no wrong merges.** Different rituals, relatives and detail shots stay apart; jewellery and venue shots group on scene alone.
- Fixed: consecutive burst frames were labelled "visually identical" (copies). Now frames from the same camera sequence within 5 s are similar shots. Fixed: background guests marked groups "face check uncertain". Only main subjects (face side ≥ 0.5 × the largest face) decide now, and review flags dropped from 50 to 24 of 98 groups.
- Observed: in rituals the main-face set changes almost every frame (relatives lean in or turn away; 1–2 unmatched faces per pair), while scene similarity stays at 0.84–0.99. Strict face-set groups therefore stay small (62 of 98 have 2 photos). Merging them would break TC4, so the plan is a separate "moment" layer (time + scene) above shot groups.

## Phase 5: eye-state model comparison (2026-12-04)
Data: 320 random frontal faces (size ≥ 40 px, |yaw| ≤ 0.6, JPEG only) from the real folder 10060220, labelled by eye by visual inspection: 126 open, 109 closed, 85 unclear (sunglasses, heavy blur, occluded, not a face). "Closed" means no iris visible in the photo, which includes downcast gazes during rituals, since those read as closed eyes to a client.

| Method | AUC (closed vs open) | Notes |
|---|---|---|
| MediaPipe Face Landmarker v2, `max(eyeBlinkLeft, eyeBlinkRight)` on a 1.6× face crop upscaled to 256 px | **0.83** | Found the face in 277/320 crops (9 labelled faces missed); median 7.5 ms per face on M4 CPU; model 3.76 MB, `face_landmarker.task` float16, SHA-256 64184e22…bc9ff; Apache-2.0 (to confirm against the model card before shipping) |
| Baseline: dark-pixel × contrast in YuNet eye patches | 0.50 | No signal; rejected |

Operating points (MediaPipe blink score): ≥ 0.3 → recall 0.64, precision 0.89, 8/126 open eyes wrongly flagged; ≥ 0.4 → 0.52 / 0.93 / 4; ≥ 0.5 → 0.37 / 0.97 / 1.
Most misses are downcast gazes that the blink score rates as open. Next: add `eyeLookDownLeft/Right` and head pitch as a second signal, and use the score as a soft quality penalty rather than a hard reject.

### Decision and licence check (2026-12-04)
- User confirmed MediaPipe Face Landmarker for eye state.
- Licence verified in Google's own model cards (bundled in the Hugging Face repo): BlazeFace short-range, Face Mesh V2 and Blendshape V2 are each "LICENSED UNDER Apache License, Version 2.0".
- Model cards list identity recognition and surveillance as out of scope. Pixvani uses only the eye, gaze and smile blendshapes of faces already detected; identity comes from SFace, not this model.
- Pinned URL: `huggingface.co/litert-community/MediaPipe-FaceLandmarker` at revision cfb66f4. The file is byte-identical to Google's `float16/latest` file (SHA-256 64184e22…bc9ff).
- Packaging note: the `mediapipe` 1.3.0 wheel depends on `opencv-contrib-python` and `matplotlib`. The venv therefore contains two OpenCV wheels of the same version (5.1.0.95). This works, but needs cleaning up before packaging (Phase 10).

### Phase 5 measurements (engine `analyze_quality`)
- **Per photo:**
  - sharpness: Laplacian variance of the sharpest 10% of tiles on a 1000 px copy, so bokeh doesn't penalise a sharp subject.
  - whole-frame sharpness.
  - brightness, clipped highlights (≥ 250), crushed shadows (≤ 5).
  - Immerkær noise σ.
- **Per face**, from stored boxes (detection is not repeated):
  - inner-face sharpness and brightness at 128 px, clipped fraction.
  - MediaPipe on a 1.6× crop at 256 px: blink left/right, look-down, smile.
- **Speed:** about 280 ms per photo warm on M4, mostly decoding.
- **Real folder 10060220:**
  - 316 photos measured in 1.1 min (4.9 photos/s); the 118 RAW twins were not measured.
  - 2,810 faces measured; MediaPipe found eyes on 1,855 (66%). The rest are small, profile or blocked faces, which get no eye penalty.
  - Spot-check of sharpness extremes: the top 6 are all the intricate mandapam décor (~5,100–5,400). The bottom 6 include an intentional red silhouette (25), a low-key portrait (569) and a well-focused groom portrait (575).
  - **Conclusion: raw sharpness tracks scene detail, not focus quality.** It is only meaningful *relative to other shots in the same shot group*. Phase 5 scoring normalises each metric within the group and never uses absolute cut-offs. Low-key and silhouette shots must not be marked "dark" or "blurry" on absolute values.

### Phase 5: venue/décor check and eye resolution for group photos (2026-12-04)
- **Venue/décor (scene) groups are fine as scored.** 20 scene groups (59 photos) in both folders checked by eye: mandapam, stage décor, entrance, venue sign, jewellery boxes, trumpets. Every group is a set of near-identical repeats (same framing); score gaps are 0–4 points and no pick was worse than the alternatives. The feared case (busy, off-framed décor winning on detail) does not occur because grouping only collects near-identical frames. `P.sceneHalving` and the exposure terms are unchanged.
- **Finding: wide group photos were scored as "scene".** In 10160220, three groups of ~40-person outdoor group photos (34–43 faces each) had every face below 24 px in the 1600 px analysis copy, so no face counted and eyes were ignored, although blinks matter most there.
- **Cause: eyes were read from the 1600 px copy.** Those faces are ~20 px there; checked by eye on one 41-face frame, 13 faces read "closed" (blink ≥ 0.6) and nearly all were open, often smiling, eyes. In the 6000 px original the same faces are 60–110 px: 2 read closed, and both were.
- **Change:** the engine re-reads eyes from the full-resolution original for faces under 64 px in the analysis copy (decode only, ~0.33 s per photo; sharpness and exposure stay on the analysis copy, so their scale is unchanged). It stores `faces.eye_px` (migration 007), the face size the eye model saw. The scorer trusts eyes from `EYE_MIN_PX` = 48 px up, and a face counts as a main subject when it is near the largest face and either ≥ 24 px in the copy or has readable eyes. Migration 007 marks photos with small faces for re-measuring.
- **Effect on real folders:**
  - Faces re-read from the original: 10060220 1,832 of 2,810; 10160220 16,426 of 19,143. Eyes found about the same (1,121 → 1,065; 13,084 → 13,223). "Closed" readings fell 91 → 33 and 750 → 308.
  - Random sample of 60 faces now read closed (10160220), checked by eye: about 50 are closed or downcast (downcast counts as closed by design). The misses are squinting smiles, sun squints and sunglasses.
  - Two large reversals checked by face: the old "closed" readings were open eyes behind glasses (0.7 → 0.39, 0.6 → 0.17). A weaker spot: seated audience shots have many guests in a 0.43–0.6 "half-closed" band (lowered or sideways gaze).
  - 10160220: the three 40-person groups now score as "people"; the best pick changed in 63 of 349 groups. 10060220 (mostly close-ups): no best pick changed; agreement with the user's round-2 labels 72% → 71% (one more scorer tie).
  - Cost: re-measuring 1,366 photos of 10160220 took 8.7 min (0.38 s/photo, was ~0.24 s/photo).

### Phase 5: pose, expression, worst face, coverage (2026-12-04)
- **Smiles:** MediaPipe smile blendshape checked by eye on real crops: 0 neutral, 0.15–0.3 faint, 0.35–0.5 soft smile, ≥ 0.55 clear smile. Counted per main face like eyes (`smile / 0.6`, capped at 1), relative to the group's best shot, 5 points per person (a blink is 14).
- **Turned away or hidden:** the Phase 4 yaw proxy was rejected after a by-eye check: it saturates around 45°, so the bride's flattering three-quarter poses read 0.94, the same as profiles. Instead, a main face large enough to read eyes where MediaPipe finds no face counts as turned away or hidden (profile, back of the head, hand or pallu over the face). 4 points per person: weaker than a blink because MediaPipe also misses some blurred or downcast faces, and a few hands are detected as faces. At 8 points, agreement with the user's labels fell to 69%.
- **Worst face:** the softest measurable main face (with 2+ faces) is compared with the best shot's softest face, 6 points per halving, so one sharp face cannot hide a blurred one.
- **Coverage:** every score reports main faces, faces with readable eyes, and a confidence (high ≥ 70% read, medium ≥ 40%, low below; scene = high). Shown in Selections details and the chip tooltip.
- **Effect:** agreement with the user's round-2 labels 72% → 77% (24/31). Best pick changed in 10/96 groups (10060220) and 76/349 (10160220). In 25 of those, the new best has one more partly closed eye reading, all within 2–5 points (tie-breaker range).

### Phase 5: ritual profile (2026-12-04)
- Closed-eye readings are bimodal in look-down: true blinks at ~0, downcast gazes 0.4–0.9 (gap 0.1–0.3), so a look-down cut at 0.35 separates them.
- Tried: a shot group is a "ritual" when on average ≥ 50% of main faces with readable eyes look down; there, downcast gazes are not counted as closed (real blinks still are) and smiles are ignored. It flagged 31/96 groups (10060220) and 72/349 (10160220).
- Result: agreement with the user's labels fell 77% → 71%; on labelled pairs in "ritual" groups only 5/10. By eye, the flipped pairs were the entrance procession (dancers looking down at their lamps), where the user picked the shot with more faces up and visible.
- Briefly adopted, then **reversed by the user (2026-12-04): downcast gazes count as closed eyes, rituals included**, to keep the 77% agreement. Removed from the scorer; relative scoring still means a group where everyone looks down in every shot loses nothing.

### Phase 5: partly covered faces (2026-12-04)
- YuNet detection confidence checked by eye on frontal faces with eyes found: ~0.95 = clean; 0.6–0.8 = a face behind another head, a hand across it, cut by the frame edge, plus a deity statue detected as a face (in every shot of its group, so it cancels).
- Term: per main face ≥ 24 px whose eyes were found, coverage ramps from confidence 0.9 (clear) to 0.65 (fully counted), relative to the best shot, 4 points per person, under the renamed "Faces visible & facing camera" weight (`pose`).
- Effect: best pick changed in 1/96 and 4/349 groups (near-identical posed shots, 2–5 point gaps). Label agreement stays 77% (23/30).

### Phase 5: motion blur checked, no separate measurement (2026-12-04)
- Prototype: structure-tensor anisotropy of gradients (directional smear) on face crops and on each photo's sharpest 10% of tiles (10160220, 1,368 group photos, 2 min). Median 0.07, p95 0.24.
- By eye, neither the biggest face-sharpness gaps nor the biggest anisotropy gaps within shot groups show motion blur. The couple is crisp in both shots; the gaps come from out-of-focus people in front of or behind the couple, small crowd faces, and a statue. Anisotropy does not separate sharp from soft faces (faces have directional structure themselves: 0.22–0.32 sharp vs 0.25–0.29 blurred).
- Decision: no motion-blur metric. Overall and face sharpness already rank these shots. Revisit if a real motion-blurred set turns up.
- Side finding: out-of-focus bystanders near the couple's size count as main faces, so they can trigger "Softest face less sharp". Knowing who the couple and family are (reference photos) would let them be ignored.

### Phase 5: reference photos ("Who's who") (2026-12-04)
- The user may add a few photos of the bride, groom and family (New Project wizard or Selections → People). Engine `reference_face` takes the largest face's SFace embedding and writes a 256 px crop to the app folder; the source is only read.
- A photo is refused if a second face is at least 0.7× the size of the largest (we cannot tell who is meant), and if its face matches a reference already added under another role (≥ 0.5).
- A person cluster gets a role when the median of its faces' best cosine to that role's references is ≥ 0.5 and beats the next role by 0.05. Labels set by hand always win; reference labels are re-derived after every clustering.
- Checked by eye across the two real folders (same couple), references from one folder labelling the other. True matches scored 0.54–0.73: bride, groom and father both ways. Wrong ones scored 0.41–0.47: a guest labelled groom, a mixed cluster of young women, and a young woman at 0.44 to the bride. 0.4 (the cluster threshold) mislabelled them, and 0.5 labels only the right people. A blurry groom fragment (0.46) is missed, which is harmless.

### Phase 5: composition checked, no measurement (2026-12-04)
- Tried on 78 shot groups in 10060220. Camera tilt was taken as the median eye-line roll of the main faces, but it reflects people tilting their heads (up to 15° in fine photos), not the camera: unusable. Missing head room (face box within half a face of the top) differed in only 2 groups.
- A main face cut by the frame edge differed in 20 groups, and 14 when restricted to the couple or the largest faces. By eye, nearly all of these are guests, security staff or dancers stepping into the edge while the subjects are well framed. The only subject case was a tight bride portrait, probably intended. Penalising them would reorder shots on noise.
- Decision: no composition term. Grouping already collects near-identical frames, so framing barely differs within a group. The "Group photos" preset's 5% composition share went to the measured aspects.

## Phase 6: selection (2026-12-04)
- Decisions are computed fresh from groups, scores and the project's mode (`analysis/selection.ts`). Only the user's own keep/leave-out choices are stored (migration 009).
- "Keep both" can't be predicted. Over 60 labelled pairs, keep-both and decisive pairs look alike: pHash distance (median ~14 vs ~12), scene cosine (~0.89 vs ~0.91) and smile change all overlap. Balanced therefore keeps up to 2 alternatives that are visibly different (pHash ≥ 10) and within 15 points of the best, as a safety net and not as a claim of a "meaningful variation".
- 10060220 (434 photos): Strict keeps 294 and leaves out 140, with 32 flagged for a check. Balanced keeps 311. In labelled pairs where exactly one shot is kept, it is the user's choice 10/16 (Strict) and 11/17 (Balanced). Keep-both pairs are both kept 2/14 in either mode. 10160220 (1,555): Strict keeps 677, Balanced 770. Whole-project computation takes 13–200 ms.
- Conservative equals Balanced on these folders, because every medium-confidence group is already flagged for review (and so kept whole).
- Close calls (user decision): a left-out shot within 3 points of the best (`CLOSE_GAP`), ties included, is still left out but flagged for review, and so is the kept shot. Photos to check under Strict: 32 → 60 (10060220) and 188 → 469 (10160220, where many crowd groups score within a few points).

## Phase 8: export check on real photos (2026-12-04)
- 10060220, Strict: 246 photos (6.61 GB) exported to a scratch destination. A pause after 4 s (98 photos) and the resume (4.3 s) completed with 0 failures and no part files left. 5 random copies match their originals in SHA-256 and modification time.
- The first run exposed the RAW+JPEG gap above: 294 photos were exported before the fix, 246 after, with 0 pairs differing in decision.
