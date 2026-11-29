// The Sedge theme picker for GJS: GTK 4 apps (Solstice, Fern) and extension preferences.
//
// An app, after applyToApp() from sedge.js:
//     import {FileStore} from './sedge/themes.js';
//     import {ThemeManager, addToMenu} from './sedge/theme-picker.js';
//     const store = new FileStore('io.github.webhookstudios.Solstice');
//     new ThemeManager(store);              // keeps the whole app in the chosen theme
//     addToMenu(menuButton, store);         // theme, light/dark and accent at the top of the main menu
//
// Extension preferences, after applyToWindow() from sedge.js (every extension's preferences run
// in one process, so the theme is applied to this window only):
//     import {GSettingsStore} from './sedge/themes.js';
//     import {themeWindow, themeGroup} from './sedge/theme-picker.js';
//     const store = new GSettingsStore(this.getSettings());   // schema keys theme, scheme, accent
//     themeWindow(window, store, 'sprig');
//     page.add(themeGroup(store));          // an "Appearance" group with the picker
//
// This file is copied in by sedge-design/sync.py. Change the kit there.
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import * as T from './themes.js';

const dotClass = color => `sedge-dot-${color.replace('#', '')}`;
let pickerCss = null;

function addPickerCss() {
    if (pickerCss)
        return;
    let css = `
.sedge-theme-picker .sedge-picker-label { margin: 2px 4px 0 4px; }
.sedge-swatch { padding: 2px; border-radius: 999px; min-width: 0; min-height: 0; background: none; box-shadow: none; }
.sedge-swatch:hover { box-shadow: 0 0 0 2px alpha(currentColor, 0.25); }
.sedge-swatch.selected { box-shadow: 0 0 0 2px var(--accent-bg-color); }
.sedge-dot { min-width: 28px; min-height: 28px; border-radius: 999px; box-shadow: inset 0 0 0 1px rgb(128 128 128 / 45%); }
.sedge-scheme button { padding: 2px 10px; min-height: 28px; }
`;
    for (const id of Object.keys(T.THEMES)) {
        const [win, accent] = T.swatch(id);
        css += `.sedge-dot-theme-${id} { background-image: linear-gradient(135deg, ${win} 50%, ${accent} 50%); }\n`;
        css += `.sedge-dot-own-${id} { background-image: linear-gradient(135deg, ${accent} 50%, ${win} 50%); }\n`;
    }
    for (const [color] of T.ACCENTS) {
        if (color)
            css += `.${dotClass(color)} { background-color: ${color}; }\n`;
    }
    pickerCss = new Gtk.CssProvider();
    pickerCss.load_from_string(css);
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), pickerCss,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
}

/** Keeps a whole GJS app's colors, and light or dark, in step with the choice and the system. */
export class ThemeManager {
    constructor(store) {
        this.store = store;
        this.style = Adw.StyleManager.get_default();
        addPickerCss();
        // One step above the app's own stylesheet, so the theme's colors win everywhere.
        this.provider = new Gtk.CssProvider();
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), this.provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 1);
        store.onChanged(() => this.refresh());
        this.style.connect('notify::dark', () => this.refresh());
        this.refresh();
    }

    refresh() {
        const state = this.store.state();
        const forced = T.forcedDark(state);
        const scheme = forced === null ? Adw.ColorScheme.DEFAULT
            : forced ? Adw.ColorScheme.FORCE_DARK : Adw.ColorScheme.FORCE_LIGHT;
        if (this.style.get_color_scheme() !== scheme)
            this.style.set_color_scheme(scheme); // notify::dark runs refresh again
        const [pal] = T.palette(state, this.style.get_dark());
        this.provider.load_from_string(T.gtk4Css(pal));
    }

    /** The current colors, for anything the app draws itself. */
    palette() {
        return T.palette(this.store.state(), this.style.get_dark())[0];
    }
}

/** Themes one extension-preferences window. `id` keeps extensions apart (for example 'sprig').
 *  Light or dark follows the desktop unless the choice fixes it. */
export function themeWindow(window, store, id) {
    addPickerCss();
    const cls = `sedge-theme-${id}`;
    window.add_css_class(cls);
    const display = window.get_display();
    const provider = new Gtk.CssProvider();
    Gtk.StyleContext.add_provider_for_display(display, provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 1);
    const style = Adw.StyleManager.get_default();
    const refresh = () => {
        const [pal] = T.palette(store.state(), style.get_dark());
        provider.load_from_string(T.gtk4Css(pal, `window.${cls}`));
    };
    const off = store.onChanged(refresh);
    const sid = style.connect('notify::dark', refresh);
    window.connect('close-request', () => {
        off();
        style.disconnect(sid);
        Gtk.StyleContext.remove_provider_for_display(display, provider);
        return false;
    });
    refresh();
}

function label(text) {
    const lab = new Gtk.Label({label: text, xalign: 0});
    for (const cls of ['caption-heading', 'dim-label', 'sedge-picker-label'])
        lab.add_css_class(cls);
    return lab;
}

function grid() {
    return new Gtk.FlowBox({
        selection_mode: Gtk.SelectionMode.NONE, max_children_per_line: 6, min_children_per_line: 6,
        column_spacing: 4, row_spacing: 4, homogeneous: true,
    });
}

function swatch(tip, dotCss, onClick) {
    const dot = new Gtk.Box({css_classes: ['sedge-dot', dotCss]});
    const b = new Gtk.Button({child: dot, tooltip_text: tip, halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER,
        css_classes: ['sedge-swatch']});
    b.connect('clicked', onClick);
    b._dot = dot;
    return b;
}

/** Theme swatches, light/dark/system, and accent colors, as one Gtk.Box. */
export function themePicker(store, showScheme = true) {
    addPickerCss();
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6, margin_top: 6, margin_bottom: 4,
        margin_start: 6, margin_end: 6, css_classes: ['sedge-theme-picker']});
    box.append(label('Theme'));
    const themeBtns = new Map();
    const themes = grid();
    for (const [id, theme] of Object.entries(T.THEMES)) {
        const b = swatch(theme.label, `sedge-dot-theme-${id}`, () => store.set('theme', id));
        themeBtns.set(id, b);
        themes.append(b);
    }
    box.append(themes);

    const schemeBtns = new Map();
    let schemeBox = null;
    if (showScheme) {
        schemeBox = new Gtk.Box({halign: Gtk.Align.CENTER, margin_top: 2, css_classes: ['linked', 'sedge-scheme']});
        let first = null;
        for (const [key, text] of T.SCHEMES) {
            const b = new Gtk.ToggleButton({label: text, group: first});
            first ??= b;
            b.connect('toggled', btn => {
                if (btn.get_active())
                    store.set('scheme', key);
            });
            schemeBtns.set(key, b);
            schemeBox.append(b);
        }
        box.append(schemeBox);
    }

    box.append(label('Accent color'));
    const accentBtns = new Map();
    const accents = grid();
    for (const [color, name] of T.ACCENTS) {
        const b = swatch(name, color ? dotClass(color) : 'sedge-dot-own-sedge', () => store.set('accent', color));
        accentBtns.set(color, b);
        accents.append(b);
    }
    box.append(accents);

    let ownCss = 'sedge-dot-own-sedge';
    const sync = () => {
        const s = store.state();
        for (const [id, b] of themeBtns)
            b[id === s.theme ? 'add_css_class' : 'remove_css_class']('selected');
        for (const [color, b] of accentBtns)
            b[color === s.accent ? 'add_css_class' : 'remove_css_class']('selected');
        const own = accentBtns.get('')._dot;   // the theme's own accent follows the theme
        own.remove_css_class(ownCss);
        ownCss = `sedge-dot-own-${s.theme}`;
        own.add_css_class(ownCss);
        if (schemeBox) {
            const follows = T.THEMES[s.theme].dark === null;
            schemeBox.set_sensitive(follows);
            schemeBox.set_tooltip_text(follows ? null
                : 'Pick the Sedge theme first. The other themes are always light or always dark.');
            for (const [key, b] of schemeBtns) {
                if (b.get_active() !== (key === s.scheme))
                    b.set_active(key === s.scheme);
            }
        }
    };
    const off = store.onChanged(sync);
    box.connect('destroy', () => off());
    sync();
    return box;
}

/** Puts the picker at the top of a Gtk.MenuButton's (or Gtk.PopoverMenu's) menu. */
export function addToMenu(target, store, showScheme = true) {
    const popover = target instanceof Gtk.MenuButton ? target.get_popover() : target;
    const section = new Gio.Menu();
    const item = new Gio.MenuItem();
    item.set_attribute_value('custom', new GLib.Variant('s', 'sedge-theme'));
    section.append_item(item);
    popover.get_menu_model().prepend_section(null, section);
    const picker = themePicker(store, showScheme);
    popover.add_child(picker, 'sedge-theme');
    return picker;
}

/** An "Appearance" preferences group holding the picker, for a settings page. */
export function themeGroup(store, {title = 'Appearance', description = null} = {}) {
    const group = new Adw.PreferencesGroup({title, description});
    group.add(themePicker(store));
    return group;
}
