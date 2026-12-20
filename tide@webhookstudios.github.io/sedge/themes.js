// Sedge color themes for GJS: one list for every app, from sedge-design/themes.json.
//
// No GTK here (only Gio and GLib), so GNOME Shell extension code can read the theme too, for
// anything it draws itself. The picker and the theming of windows are in theme-picker.js.
//
// A theme choice is three strings:
//   theme   a key of THEMES ('sedge' by default)
//   scheme  'system', 'light' or 'dark'. Only the Sedge theme follows it; the others are
//           always light or always dark.
//   accent  '' for the theme's own accent, or a '#rrggbb' color
//
// This file is copied in by sedge-design/sync.py. Change the kit there.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {ACCENTS, THEMES} from './themes-data.js';

export {ACCENTS, THEMES};
export const DEFAULTS = {theme: 'sedge', scheme: 'system', accent: ''};
export const SCHEMES = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];

const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const hex = v => `#${v.map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('')}`;

/** a moved t of the way toward b (both '#rrggbb'). */
export function mix(a, b, t) {
    const [x, y] = [rgb(a), rgb(b)];
    return hex(x.map((v, i) => v + (y[i] - v) * t));
}

export function luma(c) {
    const [r, g, b] = rgb(c).map(v => v / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A full, valid choice from whatever was stored. */
export function clean(state) {
    const s = {...DEFAULTS};
    for (const k of Object.keys(DEFAULTS)) {
        if (state && typeof state[k] === 'string')
            s[k] = state[k];
    }
    if (!(s.theme in THEMES))
        s.theme = 'sedge';
    if (!['system', 'light', 'dark'].includes(s.scheme))
        s.scheme = 'system';
    if (s.accent && !/^#[0-9a-fA-F]{6}$/.test(s.accent))
        s.accent = '';
    return s;
}

/** true or false when the choice fixes light or dark, null to follow the system. */
export function forcedDark(state) {
    const s = clean(state);
    const theme = THEMES[s.theme];
    if (theme.dark === null)
        return s.scheme === 'light' ? false : s.scheme === 'dark' ? true : null;
    return theme.dark;
}

/** [colors, dark] for a choice, accent applied. */
export function palette(state, systemDark = false) {
    const s = clean(state);
    const theme = THEMES[s.theme];
    const forced = forcedDark(s);
    const dark = forced === null ? systemDark : forced;
    const pal = {...(theme.dark === null ? theme[dark ? 'dark_colors' : 'light_colors'] : theme.colors)};
    if (s.accent) {
        pal.accent_bg = s.accent;
        pal.accent = dark ? mix(s.accent, '#ffffff', 0.45) : mix(s.accent, '#000000', 0.12);
        delete pal.accent_fg;
    }
    pal.accent_fg ??= luma(pal.accent_bg) > 0.55 ? '#1a1206' : '#ffffff';
    pal.badge_bg = mix(pal.accent_bg, pal.view_bg, dark ? 0.72 : 0.84);
    return [pal, dark];
}

/** [window, accent] colors for a theme's swatch (the light variant for Sedge). */
export function swatch(themeId) {
    const [pal] = palette({theme: themeId, scheme: 'light'});
    return [pal.window_bg, pal.accent_bg];
}

// libadwaita's CSS variables, and the Sedge kit's own, with the palette color each one takes.
export const LIBADWAITA = [
    ['accent-bg-color', 'accent_bg'], ['accent-fg-color', 'accent_fg'], ['accent-color', 'accent'],
    ['window-bg-color', 'window_bg'], ['window-fg-color', 'window_fg'],
    ['view-bg-color', 'view_bg'], ['view-fg-color', 'window_fg'],
    ['headerbar-bg-color', 'headerbar_bg'], ['headerbar-fg-color', 'window_fg'],
    ['headerbar-backdrop-color', 'window_bg'],
    ['sidebar-bg-color', 'sidebar_bg'], ['sidebar-fg-color', 'window_fg'], ['sidebar-backdrop-color', 'sidebar_bg'],
    ['secondary-sidebar-bg-color', 'sidebar_bg'], ['secondary-sidebar-fg-color', 'window_fg'],
    ['card-bg-color', 'card_bg'], ['card-fg-color', 'window_fg'],
    ['dialog-bg-color', 'dialog_bg'], ['dialog-fg-color', 'window_fg'],
    ['popover-bg-color', 'popover_bg'], ['popover-fg-color', 'window_fg'],
    ['thumbnail-bg-color', 'popover_bg'], ['thumbnail-fg-color', 'window_fg'],
    ['sedge-muted', 'muted'], ['sedge-line', 'line'], ['sedge-badge-bg', 'badge_bg'],
];

/** The palette as CSS variables for GTK 4. ':root' themes a whole app; an extension's
 *  preferences window passes its own window selector (see theme-picker.js). */
export function gtk4Css(pal, selector = ':root') {
    let css = `${selector} {\n${LIBADWAITA.map(([v, k]) => `  --${v}: ${pal[k]};\n`).join('')}}\n`;
    if (selector === ':root') {
        css += LIBADWAITA.filter(([v]) => !v.startsWith('sedge-'))
            .map(([v, k]) => `@define-color ${v.replaceAll('-', '_')} ${pal[k]};\n`).join('');
    }
    return css;
}

class Store {
    constructor() {
        this._listeners = new Set();
    }

    /** Calls fn(key) after a change; returns a function that stops it. */
    onChanged(fn) {
        this._listeners.add(fn);
        return () => this._listeners.delete(fn);
    }

    _emit(key) {
        for (const fn of [...this._listeners])
            fn(key);
    }

    state() {
        return clean(Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, this.get(k)])));
    }
}

/** The theme choice in ~/.config/<app id>/theme.json, so no settings schema is needed.
 *  The file is watched, so every running copy of the app follows a change made in another. */
export class FileStore extends Store {
    constructor(appId) {
        super();
        this.path = GLib.build_filenamev([GLib.get_user_config_dir(), appId, 'theme.json']);
        this._state = this._read();
        this._pending = 0;
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(this.path), 0o755); // a missing folder can't be watched
            this._monitor = Gio.File.new_for_path(this.path).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this._monitor.connect('changed', () => {
                // one reload for a burst of events
                this._pending ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => this._reload());
            });
        } catch (e) {
            this._monitor = null; // No free file watchers: changes from other copies show after a restart.
        }
    }

    _read() {
        try {
            const [, bytes] = GLib.file_get_contents(this.path);
            return clean(JSON.parse(new TextDecoder().decode(bytes)));
        } catch (e) {
            return {...DEFAULTS}; // No file yet, or a broken one: the defaults.
        }
    }

    _reload() {
        this._pending = 0;
        const fresh = this._read();
        const changed = Object.keys(DEFAULTS).filter(k => fresh[k] !== this._state[k]);
        this._state = fresh;
        for (const key of changed)
            this._emit(key);
        return GLib.SOURCE_REMOVE;
    }

    destroy() {
        this._monitor?.cancel();
        if (this._pending)
            GLib.source_remove(this._pending);
        this._listeners.clear();
    }

    get(key) {
        return this._state[key];
    }

    set(key, value) {
        if (this._state[key] === value)
            return;
        this._state = clean({...this._state, [key]: value});
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(this.path), 0o755);
            GLib.file_set_contents(this.path, JSON.stringify(this._state));
        } catch (e) {
            // The choice still applies until the app closes.
        }
        this._emit(key);
    }
}

/** The theme choice in GSettings: the schema needs string keys theme ('sedge'), scheme
 *  ('system') and accent (''). Works in extension preferences and in the shell. */
export class GSettingsStore extends Store {
    constructor(settings) {
        super();
        this.settings = settings;
        this._id = settings.connect('changed', (_s, key) => {
            if (key in DEFAULTS)
                this._emit(key);
        });
    }

    get(key) {
        return this.settings.get_string(key);
    }

    set(key, value) {
        if (this.get(key) !== value)
            this.settings.set_string(key, value);
    }

    destroy() {
        this.settings.disconnect(this._id);
        this._listeners.clear();
    }
}

// ---- the theme shared by every Sedge app ----------------------------------------------------
// ~/.config/webhookstudios/theme.json holds the shared look; apps/<app id>.json says whether each
// app follows it (each app writes only its own); welcome.json marks the once-ever popup as shown;
// grove.json says how to start Grove on its Appearance page.

export const SHARED_DIR = GLib.build_filenamev([GLib.get_user_config_dir(), 'webhookstudios']);
const themePath = () => GLib.build_filenamev([SHARED_DIR, 'theme.json']);
const appPath = id => GLib.build_filenamev([SHARED_DIR, 'apps', `${id}.json`]);

function readJson(path) {
    try {
        const [, bytes] = GLib.file_get_contents(path);
        const v = JSON.parse(new TextDecoder().decode(bytes));
        return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
    } catch (e) {
        return null;
    }
}

function writeJson(path, data) {
    try {
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
        GLib.file_set_contents(path, JSON.stringify(data, null, 2)); // writes a temporary file, then renames it
    } catch (e) {
        // The choice still applies until the app closes.
    }
}

const sameLook = (a, b) => Object.keys(DEFAULTS).every(k => a[k] === b[k]);

/** The look every following app uses, or null if nobody has set one. */
export function loadShared() {
    const v = readJson(themePath());
    return v ? clean(v) : null;
}

export function saveShared(state, by) {
    const data = readJson(themePath()) ?? {};
    delete data.apply_to_all; // an older format kept the per-app switch here
    Object.assign(data, {version: 1, by}, Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, state[k]])));
    writeJson(themePath(), data);
}

export function loadFollow(id) {
    const v = readJson(appPath(id));
    return typeof v?.follow === 'boolean' ? v.follow : null;
}

export function saveFollow(id, name, follow) {
    writeJson(appPath(id), {...readJson(appPath(id)) ?? {}, name, follow});
}

/** [{id, name, follow}] of every app that has joined the shared theme, by name. */
export function listApps() {
    const out = [];
    try {
        const dir = Gio.File.new_for_path(GLib.build_filenamev([SHARED_DIR, 'apps']));
        const en = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = en.next_file(null))) {
            const fn = info.get_name();
            if (!fn.endsWith('.json'))
                continue;
            const v = readJson(GLib.build_filenamev([SHARED_DIR, 'apps', fn]));
            if (!v)
                continue;
            const id = fn.slice(0, -5);
            out.push({id, name: v.name ?? id.split('.').pop(), follow: v.follow !== false});
        }
    } catch (e) {
        // No apps folder yet.
    }
    return out.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

export const welcomeShown = () => GLib.file_test(GLib.build_filenamev([SHARED_DIR, 'welcome.json']), GLib.FileTest.EXISTS);
export const markWelcome = by => writeJson(GLib.build_filenamev([SHARED_DIR, 'welcome.json']),
    {shown_by: by, at: Math.floor(Date.now() / 1000)});

export function groveCommand() {
    const v = readJson(GLib.build_filenamev([SHARED_DIR, 'grove.json']));
    if (typeof v?.exe !== 'string')
        return null;
    if (!GLib.file_test(v.exe, GLib.FileTest.EXISTS) && !GLib.find_program_in_path(v.exe))
        return null;
    return [v.exe, ...(v.args ?? []).filter(a => typeof a === 'string')];
}

/** Starts Grove on its Appearance page. */
export function openGrove() {
    const cmd = groveCommand();
    if (cmd) {
        try {
            Gio.Subprocess.new(cmd, Gio.SubprocessFlags.NONE);
        } catch (e) {
            // Grove went missing since grove.json was written.
        }
    }
}

/** The theme shared by every Sedge app, with this app's own store underneath. With follow on (the
 *  default) get() and set() use webhookstudios/theme.json; off, they use the app's own store, so
 *  the app keeps a look of its own. Gio and GLib only, so it works in the shell too. */
export class SharedStore extends Store {
    constructor(appId, name, own, existingUser = null) {
        super();
        Object.assign(this, {appId, name, own});
        this._followListeners = new Set();
        const ownState = own.state();
        existingUser ??= (own.path && GLib.file_test(own.path, GLib.FileTest.EXISTS)) || !sameLook(ownState, DEFAULTS);
        this.greet = false;   // show "Using your … theme" once: this app just joined an existing look
        this.welcome = false; // show the once-ever "Pick a look" popup
        let follow = loadFollow(appId);
        if (follow === null) {
            const shared = loadShared();
            if (!shared) { // the first app with the shared theme: its look becomes the shared one
                this.welcome = !existingUser && sameLook(ownState, DEFAULTS) && !welcomeShown();
                saveShared(ownState, appId);
                follow = true;
            } else if (sameLook(shared, ownState)) {
                follow = true;
            } else if (!existingUser) { // a new app starts in the look the person already picked
                this.greet = !sameLook(shared, DEFAULTS);
                follow = true;
            } else { // nobody's look changes on update
                follow = false;
            }
            saveFollow(appId, name, follow);
        }
        this.follow = follow;
        this.shared = loadShared() ?? {...ownState};
        this.following = listApps().filter(a => a.follow).length;
        this.grove = groveCommand() !== null;
        this.open = false; // the menu's themes fold; closed at start
        this._offOwn = own.onChanged(key => {
            if (!this.follow)
                this._emit(key);
        });
        this._pending = 0;
        this._monitors = [];
        this._poll = 0;
        try {
            GLib.mkdir_with_parents(GLib.build_filenamev([SHARED_DIR, 'apps']), 0o755);
            for (const path of [SHARED_DIR, GLib.build_filenamev([SHARED_DIR, 'apps'])]) {
                const m = Gio.File.new_for_path(path).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
                m.connect('changed', () => {
                    this._pending ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => this._reload());
                });
                this._monitors.push(m);
            }
        } catch (e) {
            // No free file watchers: look at the files' times every 2 seconds instead.
            this._monitors.forEach(m => m.cancel());
            this._monitors = [];
            this._stamp = this._stamps();
            this._poll = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
                const s = this._stamps();
                if (s !== this._stamp) {
                    this._stamp = s;
                    this._reload();
                }
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _stamps() {
        return [themePath(), GLib.build_filenamev([SHARED_DIR, 'apps']), appPath(this.appId),
            GLib.build_filenamev([SHARED_DIR, 'grove.json'])].map(p => {
            try {
                return Gio.File.new_for_path(p).query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null)
                    .get_attribute_uint64('time::modified');
            } catch (e) {
                return 0;
            }
        }).join(',');
    }

    _reload() {
        this._pending = 0;
        const before = this.state();
        const follow = loadFollow(this.appId);
        if (follow !== null)
            this.follow = follow;
        this.shared = loadShared() ?? this.shared;
        this.following = listApps().filter(a => a.follow).length;
        this.grove = groveCommand() !== null;
        this._emitFollow();
        const after = this.state();
        for (const key of Object.keys(DEFAULTS)) {
            if (before[key] !== after[key])
                this._emit(key);
        }
        return GLib.SOURCE_REMOVE;
    }

    /** Calls fn() when the switch, the count of following apps or Grove's link changed. */
    onFollowChanged(fn) {
        this._followListeners.add(fn);
        return () => this._followListeners.delete(fn);
    }

    _emitFollow() {
        for (const fn of [...this._followListeners])
            fn();
    }

    get(key) {
        return this.follow ? this.shared[key] : this.own.get(key);
    }

    set(key, value) {
        if (!this.follow) {
            this.own.set(key, value);
            return;
        }
        if (this.shared[key] === value)
            return;
        this.shared = clean({...this.shared, [key]: value});
        saveShared(this.shared, this.appId);
        this._emit(key);
    }

    /** On makes this app's look the shared one; off, the app keeps the current look as its own. */
    setFollow(on) {
        if (on === this.follow)
            return;
        const current = this.state();
        if (on) {
            this.shared = {...current};
            saveShared(current, this.appId);
        } else {
            for (const key of Object.keys(DEFAULTS))
                this.own.set(key, current[key]);
        }
        this.follow = on;
        saveFollow(this.appId, this.name, on);
        this.following = listApps().filter(a => a.follow).length;
        this._emitFollow();
    }

    destroy() {
        this._monitors.forEach(m => m.cancel());
        if (this._pending)
            GLib.source_remove(this._pending);
        if (this._poll)
            GLib.source_remove(this._poll);
        this._offOwn();
        this.own.destroy?.();
        this._listeners.clear();
        this._followListeners.clear();
    }
}

/** Whether GNOME Shell's own UI (menus, panels) is dark right now, for shell code, which has no
 *  libadwaita. The shell is dark unless the desktop asks for light: 'default' means dark here,
 *  even though apps read 'default' as light. */
export function desktopDark() {
    try {
        const s = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        return s.get_string('color-scheme') !== 'prefer-light';
    } catch (e) {
        return false;
    }
}
