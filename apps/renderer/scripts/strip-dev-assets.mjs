// Vite copies all of assets/ into dist/. Dev-only models must never ship in a bundle.
import { rmSync } from 'node:fs';

// Dev-only samples (VRM Public Licence, redistribution allowed, but the repo ships only CC0).
for (const file of ['dist/models/dev-sample.vrm', 'dist/models/seed-san.vrm', 'dist/models/dev-vrm0.vrm']) {
  rmSync(file, { force: true });
}
