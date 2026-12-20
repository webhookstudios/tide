// The Sedge theme picker for GJS: GTK 4 apps (Solstice, Fern) and extension preferences.
//
// An app, after applyToApp() from sedge.js:
//     import {FileStore} from './sedge/themes.js';
//     import {ThemeManager, addToMenu} from './sedge/theme-picker.js';
//     const store = new FileStore('io.github.webhookstudios.Solstice');
//     new ThemeManager(store);              // keeps the whole app in the chosen theme
//     addToMenu(menuButton, store);         // a "Themes · Sedge" fold at the top of the main menu
//
// For the theme shared by every Sedge app, wrap the app's own store (in the shell too):
//     const store = new SharedStore('io.github.webhookstudios.Solstice', 'Solstice', new FileStore(...));
// It follows ~/.config/webhookstudios/theme.json, and the picker gains "Apply to all apps".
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
.sedge-fold { padding: 4px 8px; }
.sedge-dot.sedge-dot-small { min-width: 16px; min-height: 16px; }
.sedge-link { padding: 0 2px; min-height: 0; color: var(--accent-color); font-weight: bold; }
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
    // Only Sedge has both; for the others a line says which it is instead.
    const fixedLabel = new Gtk.Label({xalign: 0, margin_start: 4, margin_top: 2, css_classes: ['caption', 'dim-label']});
    if (schemeBox)
        box.append(fixedLabel);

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
            const fixed = T.THEMES[s.theme].dark;
            schemeBox.set_visible(fixed === null);
            fixedLabel.set_visible(fixed !== null);
            if (fixed !== null)
                fixedLabel.set_label(`${T.THEMES[s.theme].label} is a ${fixed ? 'dark' : 'light'} theme`);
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

/** "Apply to all apps", under the picker: a switch, how many apps follow, and a link to Grove. */
export function followRow(store) {
    const row = new Gtk.Box({spacing: 10, margin_start: 6, margin_end: 6, margin_top: 4, margin_bottom: 4});
    const text = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, hexpand: true, valign: Gtk.Align.CENTER});
    text.append(new Gtk.Label({label: 'Apply to all apps', xalign: 0}));
    const line = new Gtk.Box({spacing: 4});
    const count = new Gtk.Label({xalign: 0, css_classes: ['caption', 'dim-label']});
    const dot = new Gtk.Label({label: '·', css_classes: ['dim-label']});
    const link = new Gtk.Button({label: 'Manage in Grove', css_classes: ['flat', 'caption', 'sedge-link']});
    link.connect('clicked', () => T.openGrove());
    [count, dot, link].forEach(w => line.append(w));
    text.append(line);
    row.append(text);
    const sw = new Gtk.Switch({valign: Gtk.Align.CENTER, tooltip_text: 'Keep the same look in every Sedge app'});
    sw.connect('notify::active', () => store.setFollow(sw.get_active()));
    row.append(sw);
    const sync = () => {
        if (sw.get_active() !== store.follow)
            sw.set_active(store.follow);
        count.set_label(!store.follow ? `Only ${store.name} uses this look`
            : store.following > 1 ? `${store.following} apps follow` : 'Apps you install later use it too');
        dot.set_visible(store.grove);
        link.set_visible(store.grove);
    };
    const off = store.onFollowChanged(sync);
    row.connect('destroy', () => off());
    sync();
    return row;
}

/** The picker, plus "Apply to all apps" when the store is a SharedStore. */
export function pickerWithFollow(store, showScheme = true) {
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 2});
    box.append(themePicker(store, showScheme));
    if (store instanceof T.SharedStore) {
        box.append(new Gtk.Separator({margin_top: 4}));
        box.append(followRow(store));
    }
    return box;
}

const themeTitle = store => `Themes  ·  ${T.THEMES[store.get('theme')].label}`;

/** A "Themes · Ember" header with the theme's dot; the picker opens under it. Starts closed. */
export function themeFold(store, showScheme = true) {
    addPickerCss();
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
    const header = new Gtk.Button({css_classes: ['flat', 'sedge-fold']});
    const row = new Gtk.Box({spacing: 8});
    const chev = Gtk.Image.new_from_icon_name('pan-end-symbolic');
    const title = new Gtk.Label({xalign: 0, hexpand: true});
    const dot = new Gtk.Box({css_classes: ['sedge-dot', 'sedge-dot-small', `sedge-dot-theme-${store.get('theme')}`], valign: Gtk.Align.CENTER});
    [chev, Gtk.Image.new_from_icon_name('applications-graphics-symbolic'), title, dot].forEach(w => row.append(w));
    header.set_child(row);
    const revealer = new Gtk.Revealer({transition_type: Gtk.RevealerTransitionType.SLIDE_DOWN});
    revealer.set_child(pickerWithFollow(store, showScheme));
    box.append(header);
    box.append(revealer);
    box.setOpen = on => {
        revealer.set_reveal_child(on);
        chev.set_from_icon_name(on ? 'pan-down-symbolic' : 'pan-end-symbolic');
        if ('open' in store)
            store.open = on; // stays as left while the app runs
    };
    header.connect('clicked', () => box.setOpen(!revealer.get_reveal_child()));
    let dotCss = `sedge-dot-theme-${store.get('theme')}`;
    const sync = () => {
        title.set_label(themeTitle(store));
        dot.remove_css_class(dotCss);
        dotCss = `sedge-dot-theme-${store.get('theme')}`;
        dot.add_css_class(dotCss);
    };
    const off = store.onChanged(sync);
    box.connect('destroy', () => off());
    box.setOpen(store.open ?? false);
    sync();
    return box;
}

/** The once-ever "Pick a look" popup (welcome) or a theme dialog. */
export function showThemeDialog(parent, store, welcome = false) {
    const dialog = new Adw.Dialog({title: welcome ? 'Pick a look' : 'Theme', content_width: 340});
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8, margin_top: 12, margin_bottom: 18,
        margin_start: 18, margin_end: 18});
    box.append(new Gtk.Label({wrap: true, xalign: 0, max_width_chars: 40, css_classes: ['dim-label'],
        label: welcome ? "It applies to every Sedge app, including ones you install later. You can change it in any app's menu."
            : "Change it here, or in any app's menu."}));
    box.append(welcome ? themePicker(store) : pickerWithFollow(store));
    const done = new Gtk.Button({label: 'Done', halign: Gtk.Align.END, margin_top: 6, css_classes: ['suggested-action', 'pill']});
    done.connect('clicked', () => dialog.close());
    box.append(done);
    const view = new Adw.ToolbarView({content: box});
    view.add_top_bar(new Adw.HeaderBar());
    dialog.set_child(view);
    dialog.present(parent);
    return dialog;
}

function greet(target, store, fold) {
    const win = target.get_root();
    if (store.welcome) {
        store.welcome = false;
        if (!T.welcomeShown()) {
            T.markWelcome(store.appId);
            showThemeDialog(win, store, true);
        }
        return;
    }
    if (!store.greet)
        return;
    store.greet = false;
    const content = win instanceof Adw.ApplicationWindow ? win.get_content() : null;
    if (!content)
        return;
    let overlay = content instanceof Adw.ToastOverlay ? content : null;
    if (!overlay) {
        win.set_content(null);
        overlay = new Adw.ToastOverlay({child: content});
        win.set_content(overlay);
    }
    const toast = new Adw.Toast({title: `Using your ${T.THEMES[store.get('theme')].label} theme`, button_label: 'Change', timeout: 7});
    toast.connect('button-clicked', () => {
        fold.setOpen(true);
        if (target instanceof Gtk.MenuButton)
            target.popup();
    });
    overlay.add_toast(toast);
}

/** Puts the themes fold at the top of a Gtk.MenuButton's (or Gtk.PopoverMenu's) menu. */
export function addToMenu(target, store, showScheme = true) {
    const popover = target instanceof Gtk.MenuButton ? target.get_popover() : target;
    const section = new Gio.Menu();
    const item = new Gio.MenuItem();
    item.set_attribute_value('custom', new GLib.Variant('s', 'sedge-theme'));
    section.append_item(item);
    popover.get_menu_model().prepend_section(null, section);
    const fold = themeFold(store, showScheme);
    popover.add_child(fold, 'sedge-theme');
    if (store instanceof T.SharedStore && target instanceof Gtk.Widget && (store.welcome || store.greet)) {
        const id = target.connect('map', () => {
            target.disconnect(id);
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                greet(target, store, fold);
                return GLib.SOURCE_REMOVE;
            });
        });
    }
    return fold;
}

/** An "Appearance" preferences group: a "Themes · Ember" row that opens to the picker. */
export function themeGroup(store, {title = 'Appearance', description = null} = {}) {
    addPickerCss();
    const group = new Adw.PreferencesGroup({title, description});
    const row = new Adw.ExpanderRow({title: themeTitle(store)});
    const child = new Gtk.ListBoxRow({activatable: false, selectable: false});
    child.set_child(pickerWithFollow(store));
    row.add_row(child);
    const off = store.onChanged(() => row.set_title(themeTitle(store)));
    row.connect('destroy', () => off());
    group.add(row);
    return group;
}
