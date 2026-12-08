# Research: is there a better Bread candidate on Replicate? (2026-12-06)

Documentary only: no model was run. Owner question: "thoroughly check if in Replicate is better
candidate than Bread".

## Method

- **Enumeration.** S-19 (`context/archive/2026-09-28-cloud-model-comparison/research.md:150-153`)
  could not list Replicate's models: the API returned 401 without a token and site search rendered
  empty. This time the public sitemap `https://replicate.com/sitemap-models.xml` (lastmod
  2026-12-06) gave **6,141** model slugs. They were filtered for low-light, night, denoise, noise,
  retinex, exposure, illumination, enhance, restore and the names of known restoration
  architectures; the matches were read one by one.
- **Facts per model** come from its public page, read 2026-12-06: the "approximately $X to run"
  line, "Predictions typically complete within …", the GPU, and the readme. The sitemap's
  `lastmod` is a page date, not a model-version date, so it is not used as evidence of new versions.
- **Not checked:** exact input schemas and output-size limits (they need an API token), and
  quality — nothing was run.

## Faithful restoration models (Bread's role)

| Model                      | Task                                                     | Price / time (page) | Notes                                                                                                                                                                  |
| -------------------------- | -------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mingcv/bread` (reference) | low light + denoise                                      | $0.00060 / 3 s, T4  | baseline                                                                                                                                                               |
| `vis-opt-group/sci`        | exposure only                                            | $0.00025 / 2 s, T4  | MIT; no denoising (S-19)                                                                                                                                               |
| `cjwbw/night-enhancement`  | night light effects                                      | $0.00057 / 3 s, T4  | old; known since S-17                                                                                                                                                  |
| `megvii-research/nafnet`   | denoise only                                             | $0.034 / 3 min, T4  | STOP in S-19's Phase 3 core gate                                                                                                                                       |
| `cszn/scunet`              | denoise only                                             | $0.022 / 100 s, T4  | denoise alone lost to a no-denoise control in S-20 step 1                                                                                                              |
| `sczhou/lednet`            | low light + deblur                                       | $0.031 / 138 s, T4  | S-Lab licence, non-commercial: excluded                                                                                                                                |
| **`mv-lab/instructir`**    | all-in-one incl. denoise and low-light, text instruction | $0.027 / 120 s, T4  | MIT (github.com/mv-lab/InstructIR LICENSE). Readme: "it struggles to generalize on real-world images". Low-light trained on LOL. **Not tested by any earlier change.** |
| `cjwbw/daclip-uir`         | universal restoration (IR-SDE)                           | $0.063 / 65 s, L40S | MIT. Readme: "difficult to process some real-world images", and "directly resizing input images will lead a poor performance"                                          |
| `schvffler/low-exposure`   | unknown                                                  | $0.013 / 9 s, H100  | "This model doesn't have a readme"                                                                                                                                     |

## Newer or other entries, not suitable

- **`craterviewai/denoise`, `craterviewai/enhance`** (created about two weeks before 2026-12-06): a
  wrapper that forwards the photo to CraterView.ai under the caller's own key, which would add a
  further processor. Readme: "Detail under heavy grain is drawn, not recovered."
- **`proplabs/photo-enhancement`**: interior real-estate photos; "Output is watermarked by default".
- **`colinhughes2121/ai-low-light-photo-fixer`**: no readme; `strength`/`seed` inputs suggest a
  generative model (S-19 already noted it).
- **`flux-kontext-apps/restore-image`** and the official generative editors (`google/nano-banana*`,
  `bytedance/seedream-5-*`, `black-forest-labs/flux-3-image`, `alibaba/qwen-image-3*`,
  `openai/gpt-image-2.6-sunburst`): the generative class S-19 compared. Through Replicate they add an
  intermediary without a DPA, so they are worse than the direct OpenAI integration production uses.
- **`topazlabs/image-upscale`**: upscaling only ($0.05 per unit up to 12 MP output); no denoise
  model in its list.

## Production blocker (applies to every Replicate model)

- `https://replicate.com/privacy` (read 2026-12-06) says Replicate "is designated as a 'processor'
  or 'service provider' when processing customer personal information". It names no data
  processing agreement, standard contractual clauses or EU–US Data Privacy Framework.
- `https://replicate.com/terms` (read 2026-12-06) contains none either; `/dpa` and `/legal/dpa`
  return 404.
- Consequence: the same reason Bread is switched off (`context/foundation/production-config.md` §9;
  the `/privacy` notice says Bread "will not be switched back on before this notice is updated to
  cover it"). Not legal advice.

## Conclusion

No documented Replicate model is clearly better than Bread for faithful night-photo restoration.
InstructIR is the only untested model doing both of Bread's jobs, with its authors' own caveat on
real-world images. The next step, if wanted, is the one-photo smoke test in `change.md`.
