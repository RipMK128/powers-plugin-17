package com.mythicpowers.hud;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.ShadowColor;
import net.kyori.adventure.text.format.TextColor;

/**
 * What a menu looks like for players with the resource pack (2.7.0, hud.menus): a dark panel with a place for every button and
 * lines in the menu's colour, like the skill bar. The panel is part of the menu's title: two pictures in the pack's font
 * (HudFont), as big as the whole menu. The game draws the title first and everything else on top of it.
 */
public final class MenuLook {

    private MenuLook() {}

    /** Where the game begins to write a menu's title, seen from the menu's left edge. */
    private static final int TITLE = 8;
    private static final ShadowColor SHADOW = ShadowColor.shadowColor(8, 6, 13, 255);

    /**
     * The title of a menu with six rows, with the panel behind it.
     * @param colour of the lines, and of the title where it has none of its own
     */
    public static Component title(Component title, TextColor colour) {
        int back = HudFont.MENU.w() + 1;
        StringBuilder panel = new StringBuilder();
        HudFont.move(panel, -TITLE);
        panel.append(HudFont.MENU.letter(0));
        HudFont.move(panel, -back);
        StringBuilder lines = new StringBuilder().append(HudFont.MENU_LINES.letter(0));
        HudFont.move(lines, TITLE - back);
        return Component.text()
                .append(Component.text().font(HudFont.FONT).shadowColor(ShadowColor.none())
                        .append(Component.text(panel.toString(), NamedTextColor.WHITE))
                        .append(Component.text(lines.toString(), colour)))
                .append(title.color(colour).shadowColor(SHADOW)).build();
    }
}
