# Arya AI Tutor visual learning

- Local, original SVG educational illustrations for photosynthesis, cellular structure, membrane transport, DNA, atomic structure and an example quadratic graph.
- The existing Groq Tutor can optionally produce an `arya-diagram` fenced JSON block. Bounded labels/details are rendered as safe React flow diagrams or comparison cards, not executable diagram code. These diagrams are AI-generated and may be inaccurate.
- Twelve fixed topic matchers provide selected publisher links (NCERT, PhET, HHMI BioInteractive, OpenStax). These are suggested further reading and activities, **not** citations from live retrieval. The external content is not copied, embedded, scraped, or passed to the model.
- Exact matching against the complete 32-chapter NEET Biology outline also provides curated domain-filtered searches; unknown topics get general textbook and simulation resources. The optional Google link for matched topics searches a fixed academic catalogue label, not a student's message or history. External links open only when clicked (no referrer). Model-generated external images are never loaded and unvetted Markdown links are not clickable.
- No new API key, billing account, direct web-search provider, student data transmission, or camera setting required.
- Verified reference destinations are maintained in `src/components/Tutor/studyResources.js`. Update them periodically; do not treat the presence of a link as proof of the answer's accuracy.

## NCERT and exam-level reference guidance
NCERT textbooks and NCERT Exemplar Problems appear first. Optional subject-specific publisher links include MTG, Trueman, H. C. Verma, D. C. Pandey, R. C. Mukerjee, N. Avasthi, M. S. Chouhan, V. K. Jaiswal, R. D. Sharma and Cengage. They are reference recommendations, not ingested book data: no commercial textbook scans, practice banks or book content are stored or fed to Groq. The Tutor can produce original JEE Main/Advanced-style explanations and practice on request without adding a JEE course category. It must not claim any named text or historic exam question was retrieved without evidence.
