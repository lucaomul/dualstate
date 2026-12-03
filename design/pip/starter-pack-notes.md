# Pip visual assets — initial extraction pack

Source: approved Pip concept board, preserved as `pip-approved-reference.png`.

`poses/*.png` are transparent-background **head crops** from the expression examples on that board, manually segmented with an automated mask. They are initial low-resolution UI assets (260px upscaled), not clean original 3D renders. Inspect all edges and expressions before shipping. Decorative question marks/sparkles may be clipped. Do not claim these are full-body poses.

For the floating companion, use these head expressions until approved clean high-resolution transparent character renders are available. Keep full-body reference artwork for design guidance only.

Suggested mapping:
- idle: happy
- happy: happy
- focused: focused
- curious: curious
- concerned: concerned
- warning: warning
- thinking: thinking
- proud: proud
- sleepy: sleepy
- sad: sad
- excited: excited

Copy `poses` into `public/assets/pip/poses` and integrate using a typed asset manifest. All existing deterministic Pip behavior must remain unchanged.
