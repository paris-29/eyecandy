// Settings › Character, visual first: the active character alive on a small stage with
// "strike a pose" buttons, then every character as a card with their portrait, then
// every VRM model Eyecandy has with its portrait and licence summary.

import { invoke } from '@tauri-apps/api/core';
import { inTauri, shell } from '../bridge';
import { MOOD_POSES, MOOD_POSE_INFO, type MoodPose } from '../avatar/moodPoses';
import { portrait, Stage } from '../stage/stage';
import { BUILTINS, type Character, type ModelRef } from '../shared/characters';
import type { Settings } from '../shared/settings';

export interface GalleryCtx {
  h: <K extends keyof HTMLElementTagNameMap>(tag: K, props?: Record<string, unknown>, ...kids: (Node | string)[]) => HTMLElementTagNameMap[K];
  characters: () => Character[];
  current: () => Character;
  settings: () => Settings;
  save: (patch: Partial<Settings>) => unknown;
  newCharacter: () => void;
  refreshers: Array<() => void>;
  setStatus: (text: string, error?: boolean) => void;
}

const POSE_EMOJI: Record<MoodPose, string> = {
  peace: '✌️',
  cheer: '🙌',
  shy: '☺️',
  behindHead: '😌',
  hipsBoth: '😏',
  pout: '😤',
  thinker: '🤔',
  rubEyes: '😪',
  hug: '🥺',
  cheeks: '😮',
  scratch: '😵',
  lean: '🥱',
};

/** The pose each character shows on their card: sunny ones a peace sign, calm ones relaxed. */
const cardPose = (c: Character): MoodPose => (c.behaviour.energy > 0.55 ? 'peace' : c.behaviour.energy > 0.35 ? 'behindHead' : 'shy');
const modelKey = (m: ModelRef) => (m.kind === 'user' ? `user:${m.file}` : `bundled:${m.path}`);
const modelLabel = (m: ModelRef) => (m.kind === 'user' ? m.file.replace(/\.vrm$/i, '') : m.path.replace(/^models\//, '').replace(/\.vrm$/i, ''));

export function gallerySections(ctx: GalleryCtx): HTMLElement[] {
  const { h } = ctx;

  // ---- the stage -------------------------------------------------------------------------
  const canvas = h('canvas', { className: 'stage-canvas' });
  canvas.setAttribute('aria-label', 'Your character, live');
  const loading = h('div', { className: 'stage-loading', textContent: 'Getting ready…' });
  const name = h('div', { className: 'stage-name' });
  const tagline = h('div', { className: 'stage-tagline' });
  const mirror = h('input', { type: 'checkbox', checked: true });
  const chips = h('div', { className: 'pose-chips' });
  let stage: Stage | null = null;
  let shown = '';
  for (const kind of MOOD_POSES) {
    const info = MOOD_POSE_INFO[kind];
    const b = h('button', { type: 'button', className: 'pose-chip', title: info.label });
    b.append(h('span', { className: 'pose-emoji', textContent: POSE_EMOJI[kind] }), h('span', { className: 'pose-mood', textContent: info.mood }));
    b.addEventListener('click', () => {
      stage?.strike(kind);
      // The real her on the desktop does it too (if she can right now).
      if (mirror.checked && inTauri) void shell.emit('avatar-pose', { kind });
    });
    chips.append(b);
  }
  const stageCard = h(
    'section',
    { className: 'stage-card' },
    h('div', { className: 'stage-view' }, canvas, loading),
    h(
      'div',
      { className: 'stage-side' },
      name,
      tagline,
      h('div', { className: 'stage-label', textContent: 'Strike a pose' }),
      chips,
      h('label', { className: 'stage-mirror' }, mirror, h('span', { textContent: 'Also on the desktop' })),
    ),
  );
  stageCard.style.setProperty('--char', '#ff7ab6');

  const syncStage = () => {
    const c = ctx.current();
    name.textContent = c.name;
    tagline.textContent = c.tagline || 'Your desktop companion';
    stageCard.style.setProperty('--char', c.couchColor);
    const key = `${c.id}|${modelKey(c.model)}`;
    if (key === shown) {
      stage?.setBehaviour(c.behaviour);
      return;
    }
    shown = key;
    loading.hidden = false;
    loading.textContent = 'Getting ready…';
    stage ??= new Stage(canvas, 'full');
    stage.show(c.model, c.placeholder ?? null, c.behaviour).then(
      () => {
        loading.hidden = true;
        // She greets you with her signature pose.
        window.setTimeout(() => stage?.strike(cardPose(c), 2.5), 400);
      },
      (e) => {
        if (String(e).includes('superseded')) return;
        loading.textContent = 'Could not load this model.';
        ctx.setStatus(`Preview: ${e instanceof Error ? e.message.split('\n')[0] : e}`, true);
      },
    );
  };
  ctx.refreshers.push(syncStage);

  // ---- character cards ----------------------------------------------------------------------
  const cards = h('div', { className: 'char-grid' });
  const cardsSection = h('section', { className: 'gallery' }, h('h2', { textContent: 'Your characters' }), cards);
  let cardsKey = '';
  const syncCards = () => {
    const list = ctx.characters();
    const active = ctx.settings().character;
    const key = JSON.stringify(list.map((c) => [c.id, c.name, c.tagline, c.couchColor, modelKey(c.model), c.behaviour.energy])) + active;
    if (key === cardsKey) return;
    cardsKey = key;
    cards.replaceChildren(
      ...list.map((c) => {
        const img = h('img', { className: 'char-portrait', alt: `${c.name}`, loading: 'lazy' });
        const pic = h('div', { className: 'char-pic loading' }, img);
        const card = h(
          'button',
          { type: 'button', className: `char-card${c.id === active ? ' active' : ''}`, title: c.id === active ? `${c.name} is with you now` : `Switch to ${c.name}` },
          pic,
          h('div', { className: 'char-meta' }, h('b', { textContent: c.name }), h('span', { textContent: c.tagline || (c.builtin ? 'Built in' : 'Yours') })),
          h('div', { className: 'char-badges' }, ...(c.id === active ? [h('span', { className: 'badge on', textContent: 'With you' })] : []), h('span', { className: 'badge', textContent: modelLabel(c.model) })),
        );
        card.style.setProperty('--char', c.couchColor);
        card.addEventListener('click', () => {
          if (c.id !== ctx.settings().character) void ctx.save({ character: c.id });
        });
        portrait(c.model, cardPose(c), { placeholder: c.placeholder ?? null }).then(
          (p) => {
            img.src = p.image;
            pic.classList.remove('loading');
          },
          () => {
            pic.classList.remove('loading');
            pic.classList.add('missing');
            pic.title = 'This model could not be loaded';
          },
        );
        return card;
      }),
      (() => {
        const add = h('button', { type: 'button', className: 'char-card add', title: 'Make a new character from any VRM' });
        add.append(h('div', { className: 'char-pic plus', textContent: '+' }), h('div', { className: 'char-meta' }, h('b', { textContent: 'New character' }), h('span', { textContent: 'Your own VRM, name and personality' })));
        add.addEventListener('click', () => ctx.newCharacter());
        return add;
      })(),
    );
  };
  ctx.refreshers.push(syncCards);

  // ---- every model ------------------------------------------------------------------------------
  const models = h('div', { className: 'model-list' });
  const modelsSection = h(
    'section',
    { className: 'gallery' },
    h('h2', { textContent: 'Models (VRM)' }),
    h('p', { className: 'section-hint', textContent: 'Every avatar file Eyecandy has, how it looks and what its licence allows. Import more under Character › Add a model.' }),
    models,
  );
  let modelsKey = '';
  const syncModels = async () => {
    const list = new Map<string, { ref: ModelRef; label: string; size?: number }>();
    for (const b of BUILTINS) if (b.model.kind === 'bundled') list.set(modelKey(b.model), { ref: b.model, label: `${b.name}'s model` });
    const imported = inTauri ? await invoke<Array<{ file: string; sizeBytes: number }>>('list_models').catch(() => []) : [];
    for (const m of imported) list.set(`user:${m.file}`, { ref: { kind: 'user', file: m.file }, label: m.file.replace(/\.vrm$/i, ''), size: m.sizeBytes });
    const key = [...list.keys()].join('|') + JSON.stringify(ctx.characters().map((c) => [c.name, modelKey(c.model)]));
    if (key === modelsKey) return;
    modelsKey = key;
    models.replaceChildren(
      ...[...list.values()].map(({ ref, label, size }) => {
        const img = h('img', { className: 'model-portrait', alt: label });
        const pic = h('div', { className: 'model-pic loading' }, img);
        const facts = h('dl', { className: 'model-facts' });
        const usedBy = ctx.characters().filter((c) => modelKey(c.model) === modelKey(ref)).map((c) => c.name);
        const row = h(
          'div',
          { className: 'model-row' },
          pic,
          h('div', { className: 'model-text' }, h('b', { textContent: label }), h('span', { className: 'model-sub', textContent: [ref.kind === 'user' ? 'Imported' : 'Ships with Eyecandy', size ? `${(size / 1048576).toFixed(1)} MB` : '', usedBy.length ? `used by ${usedBy.join(', ')}` : 'not used yet'].filter(Boolean).join(' · ') }), facts),
        );
        portrait(ref, 'peace', { key: size ? String(size) : '', w: 160, h: 200 }).then(
          (p) => {
            img.src = p.image;
            pic.classList.remove('loading');
            const add = (k: string, v: string | null) => v && facts.append(h('dt', { textContent: k }), h('dd', { textContent: v }));
            add('Title', `${p.info.name} · VRM ${p.info.vrmVersion}`);
            add('Author', p.info.authors);
            add('Licence', p.info.license);
            if (!p.info.source.includes(ref.kind === 'user' ? ref.file : ref.path)) add('Note', 'File missing here: a stand-in is shown.');
          },
          () => {
            pic.classList.remove('loading');
            pic.classList.add('missing');
            facts.append(h('dd', { textContent: 'Could not be loaded (missing or not a VRM).' }));
          },
        );
        return row;
      }),
    );
  };
  ctx.refreshers.push(() => void syncModels());

  return [stageCard, cardsSection, modelsSection];
}
