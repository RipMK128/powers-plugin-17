package com.mythicpowers.test;

import com.mythicpowers.MythicPowers;
import com.mythicpowers.power.AbilitySpec;
import com.mythicpowers.power.Archetype;
import com.mythicpowers.power.Power;
import com.mythicpowers.power.PowerManager;
import com.mythicpowers.test.MiniServer.Human;
import com.mythicpowers.test.MiniServer.Thing;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.inventory.ClickType;
import org.bukkit.event.inventory.InventoryAction;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.event.inventory.InventoryType;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.TreeMap;
import java.util.UUID;

/**
 * Plays with the whole plugin on the pretend server (MiniServer): every ability of every power, rolls, the Reverse Card, every
 * menu and command, and the mistakes that were found and fixed, each with a check of its own.
 * PlayTest <an empty folder> <src/main/resources> [abilities|places|trouble|rolls|menus|commands]
 */
public final class PlayTest {

    private static int ok, bad;

    private static void check(String what, boolean good) {
        if (good) ok++;
        else {
            bad++;
            System.out.println("  FAIL  " + what);
        }
    }

    private static MiniServer s;
    private static MythicPowers plugin;
    private static PowerManager pm;

    /** Somebody with this power who can use all of it right away. */
    private static Human mage(String name, double x, double z, Power power) {
        Human h = s.join(name, x, z);
        s.ticks(6);
        give(h, power);
        return h;
    }

    private static void give(Human h, Power power) {
        pm.set(h.p, power);
        pm.setKills(h.p, 50);
        pm.resetCooldowns(h.p);
        h.health = 20;
        h.v.zero();
    }

    /** Casts and says whether the cooldown began. */
    private static boolean cast(Human h, int slot) {
        pm.resetCooldowns(h.p);
        pm.cast(h.p, slot);
        return pm.remaining(h.p, slot) > 0;
    }

    /** The first power and slot with an ability of this kind. */
    private static Map.Entry<Power, Integer> having(Archetype type) {
        for (Power p : Power.values()) {
            for (int slot = 1; slot <= 3; slot++) if (p.ability(p.defaultAbility(slot)).type() == type) return Map.entry(p, slot);
        }
        return null;
    }

    /** Seconds pass in no time here, so what a rewind goes back to gets the times it would have on a real server. */
    @SuppressWarnings("unchecked")
    private static void age(Human h) {
        try {
            Map<UUID, java.util.Deque<PowerManager.Snapshot>> all = (Map<UUID, java.util.Deque<PowerManager.Snapshot>>) Fake.get(pm, "history");
            java.util.Deque<PowerManager.Snapshot> was = all.get(h.p.getUniqueId());
            if (was == null) return;
            java.util.Deque<PowerManager.Snapshot> now = new java.util.ArrayDeque<>();
            long at = System.currentTimeMillis() - was.size() * 200L;
            for (PowerManager.Snapshot x : was) now.addLast(new PowerManager.Snapshot(x.loc(), x.health(), at += 200));
            all.put(h.p.getUniqueId(), now);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    public static void main(String[] args) throws Exception {
        Path home = Files.createTempDirectory(Path.of(args[0]), "server");
        s = new MiniServer(home, Path.of(args[1]));
        plugin = s.plugin;
        pm = plugin.powers();
        plugin.getConfig().set("roll.on-first-join", false);
        // (the sparks that always float around players would be counted as what an ability left behind)
        plugin.getConfig().set("vfx.ambient-particles", false);
        s.ticks(5);
        check("the server starts: " + s.problems(), s.problems().isEmpty());

        String part = args.length > 2 ? args[2] : "all";
        long began = System.currentTimeMillis();
        boolean all = part.equals("all");
        if (all || part.equals("abilities")) abilities();
        if (all || part.equals("places")) {
            walls();
            safePlaces();
            floating();
            lightOnTheGround();
            tightPlaces();
        }
        if (all || part.equals("trouble")) trouble();
        if (all || part.equals("rolls")) {
            card();
            rolls();
            silence();
            keys();
            pressing();
            kills();
            trust();
        }
        if (all || part.equals("menus")) menus();
        if (all || part.equals("commands")) commands();
        stop(home);

        System.out.println("playing (" + part + "): " + ok + " passed, " + bad + " failed, " + (System.currentTimeMillis() - began) / 1000 + " seconds.");
        System.exit(bad == 0 ? 0 : 1);
    }

    private static void quiet(String when) {
        check(when + ": no errors " + s.problems(), s.problems().isEmpty());
        s.errors.clear();
    }

    /** Every ability of every power, at a player and a mob in front of the caster, until nothing of it is left. */
    private static void abilities() {
        Human a = mage("Ann", 0, 0, Power.EMBER);
        Human b = mage("Bob", 0, 7, Power.GLACIER);
        Thing zombie = s.mob(1.5, 8);
        Map<Archetype, Integer> hurt = new TreeMap<>();
        for (Power power : Power.values()) {
            for (int slot = 1; slot <= 3; slot++) {
                give(a, power);
                AbilitySpec spec = pm.spec(power, power.defaultAbility(slot));
                String what = power.displayName() + "'s " + spec.name() + " (" + spec.type() + ")";
                // (some reach only a few blocks, a rewind needs a while to go back to)
                double away = spec.type() == Archetype.WALL ? Math.max(1.5, spec.range()) : spec.type() == Archetype.DASH ? 3
                        : Math.max(2, Math.min(7, spec.range() > 0 ? spec.range() * 0.7 : spec.radius() * 0.7));
                float down = (float) Math.toDegrees(Math.atan2(1.5, away));
                a.put(new Location(s.world, 0, 64, 0, 0, down));
                s.respawn(b, 0, away);
                b.v.zero();
                if (spec.type() == Archetype.REWIND) {
                    s.ticks(120);
                    age(a);
                    a.p.teleport(new Location(s.world, 0, 64, 0, 0, down));
                }
                check(what + " can be cast", cast(a, slot));
                double worst = 20;
                for (int i = 0; i < 320; i++) {
                    s.ticks(1);
                    worst = Math.min(worst, b.health);
                    if (b.health <= 0) s.respawn(b, 0, away);
                }
                if (worst < 20) hurt.merge(spec.type(), 1, Integer::sum);
                check(what + " leaves nothing behind: " + s.effects(), s.effects() <= 4);
                check(what + " takes at most 7 hearts: " + (20 - worst) / 2, 20 - worst <= 14.01);
                quiet(what);
                if (zombie.health < 20) zombie.health = 20;
            }
        }
        for (Archetype type : Archetype.values()) {
            if (having(type) != null) check("a " + type + " hurts whom it is cast at", hurt.getOrDefault(type, 0) > 0);
        }
        s.things.remove(zombie);
        a.quit();
        b.quit();
        s.ticks(20);
        quiet("everybody leaves");
    }

    /** In the middle of every ability somebody dies, leaves or walks through a portal, or the ability is taken away. */
    private static void trouble() {
        String[] what = {"the caster dies", "the caster leaves", "the caster is in the nether", "the target dies", "the target leaves", "the target is in the nether",
                "powers are turned off", "the caster gets another power", "both are in the nether"};
        Map<String, Integer> left = new TreeMap<>();
        for (int k = 0; k < what.length; k++) {
            for (int when : new int[]{3, 24}) {
                for (Power power : Power.values()) {
                    for (int slot = 1; slot <= 3; slot++) {
                        Human a = mage("Ann", 0, 0, power);
                        Human b = mage("Bob", 0, 4, Power.GLACIER);
                        a.put(new Location(s.world, 0, 64, 0, 0, 10));
                        b.put(new Location(s.world, 0, 64, 4, 180, 0));
                        AbilitySpec spec = pm.spec(power, power.defaultAbility(slot));
                        String name = power.displayName() + "'s " + spec.name() + " (" + spec.type() + "), " + what[k] + " after " + when + " ticks";
                        pm.cast(a.p, slot);
                        s.ticks(when);
                        a.health = b.health = 20;
                        switch (k) {
                            case 0 -> a.kill();
                            case 1 -> a.quit();
                            case 2 -> a.p.teleport(new Location(s.other, 0, 64, 0));
                            case 3 -> b.kill();
                            case 4 -> b.quit();
                            case 5 -> b.p.teleport(new Location(s.other, 0, 64, 0));
                            case 6 -> plugin.getConfig().set("plugin.enabled", false);
                            case 7 -> pm.set(a.p, power == Power.EMBER ? Power.VOLT : Power.EMBER);
                            default -> {
                                a.p.teleport(new Location(s.other, 0, 64, 0));
                                b.p.teleport(new Location(s.other, 0, 64, 4));
                            }
                        }
                        s.ticks(6);
                        if (k == 0) s.respawn(a, 60, 60);
                        if (k == 3) s.respawn(b, 60, 60);
                        s.ticks(30);
                        Location was = a.at();
                        s.ticks(270);
                        // somebody who was somewhere else by then isn't moved by what is left of the ability
                        if (k == 0 || k == 2) check(name + ": the caster isn't moved anymore: " + was.toVector() + " " + a.at().toVector(), a.at().getWorld() == was.getWorld() && a.at().distance(was) < 0.5);
                        if (s.effects() > 6) left.merge(spec.type() + ", " + what[k], 1, Integer::sum);
                        check(name + ": nothing is left: " + s.effects(), s.effects() <= 6);
                        quiet(name);
                        plugin.getConfig().set("plugin.enabled", true);
                        a.quit();
                        b.quit();
                        s.ticks(3);
                    }
                }
            }
        }
        if (!left.isEmpty()) System.out.println("  left behind: " + left);
    }

    /** Nothing that flies goes through a wall, however thin (2.7.0). */
    private static void walls() {
        for (Archetype type : new Archetype[]{Archetype.VOLLEY, Archetype.ORB, Archetype.BOOMERANG, Archetype.WAVE}) {
            Map.Entry<Power, Integer> who = having(type);
            Human a = mage("Ann", 0.5, 0, who.getKey());
            AbilitySpec spec = pm.spec(who.getKey(), who.getKey().defaultAbility(who.getValue()));
            int through = 0;
            for (int k = 0; k < 14; k++) {
                s.clear();
                int at = 4;
                for (int x = -12; x <= 12; x++) for (int y = 64; y < 70; y++) s.block(x, y, at, Material.STONE);
                // from everywhere, so that the steps of the flight fall differently each time
                a.put(new Location(s.world, 0.5, 64, -k * 0.1, 0, 0));
                Human b = s.join("Bob", 0.5, at + 2.6 + spec.radius());
                b.health = 20;
                cast(a, who.getValue());
                s.ticks(60);
                if (b.health < 20) through++;
                b.health = 20;
                b.quit();
            }
            s.clear();
            check(type + ": " + through + " of 14 went through a wall one block thick", through == 0);
            Human b = s.join("Bob", 0.5, 5);
            a.put(new Location(s.world, 0.5, 64, 0, 0, 2));
            cast(a, who.getValue());
            s.ticks(60);
            check(type + " still hurts somebody without a wall", b.health < 20);
            b.quit();
            a.quit();
            quiet(type + " at a wall");
        }
    }

    /** Nobody is dragged out of a place where another plugin keeps them safe (2.7.0). */
    private static void safePlaces() {
        boolean[] safe = {true};
        Listener spawn = new Listener() {
            @EventHandler
            public void onHit(EntityDamageByEntityEvent e) {
                if (safe[0] && e.getEntity().getName().equals("Bob")) e.setCancelled(true);
            }
        };
        s.listen(spawn);
        for (Archetype type : new Archetype[]{Archetype.SINGULARITY, Archetype.TORNADO, Archetype.PRISON, Archetype.WALL, Archetype.BARRIER, Archetype.OBLIVION, Archetype.JUDGEMENT,
                Archetype.TETHER, Archetype.HOOK, Archetype.TRAP, Archetype.SWAP}) {
            Map.Entry<Power, Integer> who = having(type);
            if (who == null) continue;
            AbilitySpec spec = pm.spec(who.getKey(), who.getKey().defaultAbility(who.getValue()));
            double[] moved = new double[2];
            for (int round = 0; round < 2; round++) {
                safe[0] = round == 0;
                Human a = mage("Ann", 0, 0, who.getKey());
                a.look(0, 12);
                double z = type == Archetype.BARRIER ? 1.4 : type == Archetype.WALL ? Math.max(1.5, spec.range()) : type == Archetype.OBLIVION || type == Archetype.JUDGEMENT ? 6 : 5;
                Human b = s.join("Bob", type == Archetype.SINGULARITY || type == Archetype.TORNADO ? 2 : 0.4, z);
                Location was = b.at();
                cast(a, who.getValue());
                double far = 0;
                for (int i = 0; i < 140; i++) {
                    s.ticks(1);
                    if (b.health > 0) far = Math.max(far, b.at().distance(was));
                    if (b.health < 6) b.health = 20;
                }
                moved[round] = far;
                b.health = 20;
                b.quit();
                a.quit();
                s.ticks(80);
            }
            check(type + " moves somebody who is safe there by " + Math.round(moved[0] * 10) / 10.0 + " blocks (not safe: " + Math.round(moved[1] * 10) / 10.0 + ")", moved[0] < 1.3);
            quiet(type + " at a safe place");
        }
        safe[0] = false;
    }

    /** Floating down in an ultimate a player can steer, and lands softly (2.7.0). */
    private static void floating() {
        Map.Entry<Power, Integer> who = having(Archetype.CATACLYSM);
        Human a = mage("Ann", 0, 0, who.getKey());
        a.put(new Location(s.world, 0, 80, 0));
        cast(a, who.getValue());
        s.ticks(20);
        double from = a.x;
        double top = a.y;
        double fastest = 0;
        for (int i = 0; i < 60; i++) {
            // their game moves them sideways while they hold a key
            a.v.setX(Math.min(0.2, a.v.getX() + 0.03));
            double y = a.y;
            s.ticks(1);
            fastest = Math.max(fastest, y - a.y);
        }
        check("steering while floating: " + (a.x - from) + " blocks in 3 seconds", a.x - from > 5);
        check("floating down slowly: " + fastest + " blocks a tick, " + (top - a.y) + " in all", fastest < 0.32 && top - a.y > 1);
        a.quit();
        quiet("floating");
    }

    /** Light on the ground lies on what is there, slabs, carpets and snow too (2.7.0). */
    private static void lightOnTheGround() {
        Map.Entry<Power, Integer> who = having(Archetype.RAIN);
        Map<Material, Double> tops = Map.of(Material.STONE, 65.0, Material.STONE_SLAB, 64.5, Material.WHITE_CARPET, 64.0625, Material.SNOW, 64.125, Material.AIR, 64.0);
        for (Map.Entry<Material, Double> e : tops.entrySet()) {
            Human a = mage("Ann", 0, 0, who.getKey());
            s.clear();
            for (int x = -9; x <= 9; x++) for (int z = 2; z <= 20; z++) s.block(x, 64, z, e.getKey());
            a.look(0, 14);
            cast(a, who.getValue());
            s.ticks(2);
            // (what lies flat doesn't turn to face anybody)
            double lowest = s.things.stream().filter(t -> !t.living() && t.z > 2.1 && t.set.get("Billboard") == org.bukkit.entity.Display.Billboard.FIXED).mapToDouble(t -> t.y).min().orElse(0);
            check("light on " + e.getKey() + " is at " + lowest, Math.abs(lowest - e.getValue() - 0.05) < 0.06);
            a.quit();
            s.ticks(120);
        }
        s.clear();
        quiet("light on the ground");
    }

    /** A blink never ends half inside a wall, and a rewind never in one (2.7.0). */
    private static void tightPlaces() throws Exception {
        Map.Entry<Power, Integer> who = having(Archetype.BLINK);
        Human a = mage("Ann", 0, 0, who.getKey());
        int stuck = 0, went = 0;
        for (int k = 0; k < 40; k++) {
            s.clear();
            // a long wall right beside the way
            for (int z = -2; z <= 30; z++) for (int y = 64; y < 68; y++) s.block(1, y, z, Material.STONE);
            a.put(new Location(s.world, 0.69 - k * 0.01, 64, 0, -(k % 5) * 0.8f, k % 7 - 3));
            Location from = a.at();
            cast(a, who.getValue());
            if (a.at().distance(from) > 1) went++;
            if (s.world.hasCollisionsIn(a.box())) stuck++;
            s.ticks(20);
        }
        check("a blink along a wall: " + went + " of 40 went somewhere, " + stuck + " ended in the wall", went >= 35 && stuck == 0);
        s.clear();
        a.quit();

        who = having(Archetype.REWIND);
        a = mage("Ann", 0, 0, who.getKey());
        a.put(new Location(s.world, 0.5, 64, 0.5));
        s.ticks(140);
        // she walks away, and somebody fills the place she stood in
        for (int i = 0; i < 40; i++) {
            a.x += 0.2;
            s.ticks(1);
        }
        for (int y = 64; y < 67; y++) for (int x = 0; x <= 1; x++) s.block(x, y, 0, Material.STONE);
        age(a);
        boolean back = cast(a, who.getValue());
        check("a rewind goes back: " + back + ", " + a.x, back && a.x < 7);
        check("a rewind into a place that was filled in: she is at " + a.at().getX() + ", free: " + !s.world.hasCollisionsIn(a.box()), !s.world.hasCollisionsIn(a.box()));
        s.clear();
        a.quit();
        quiet("tight places");
    }

    private static void click(Human h, Action action, Material block, EquipmentSlot hand) {
        ItemStack held = h.p.getInventory().getItem(hand);
        if (block != null) s.block(3, 64, 3, block);
        s.call(new PlayerInteractEvent(h.p, action, held, block == null ? null : s.world.getBlockAt(3, 64, 3), BlockFace.UP, hand));
        s.clear();
    }

    /** The Reverse Card: never lost, and only used up when it is meant (2.7.0). */
    private static void card() throws Exception {
        Human a = mage("Ann", 0, 0, Power.EMBER);
        Material paper = plugin.rerollCard().create(1).getType();
        Runnable fresh = () -> {
            java.util.Arrays.fill(a.bag.slots(), null);
            a.bag.slots()[0] = plugin.rerollCard().create(2);
            plugin.rerollCard().giveBack(a.p);
        };
        fresh.run();
        for (Material m : new Material[]{Material.CHEST, Material.OAK_DOOR, Material.CRAFTING_TABLE, Material.STONE_BUTTON}) {
            click(a, Action.RIGHT_CLICK_BLOCK, m, EquipmentSlot.HAND);
            s.ticks(30);
            check("opening a " + m + " with the card in hand uses nothing up", a.bag.count(paper) == 2 && pm.get(a.p) == Power.EMBER && !pm.isRolling(a.p));
        }
        // on the ground, in the air, on stairs: that is what it is for
        click(a, Action.RIGHT_CLICK_BLOCK, Material.OAK_STAIRS, EquipmentSlot.HAND);
        check("the card is used up", a.bag.count(paper) == 1);
        s.ticks(26);
        check("...and the roll begins", pm.isRolling(a.p) && pm.get(a.p) != Power.EMBER);
        a.forget();
        for (int i = 0; i < 400 && pm.isRolling(a.p); i++) {
            // (a card only listens once a second, and here a second takes no time)
            ((Map<?, ?>) Fake.get(plugin.rerollCard(), "lastUse")).clear();
            click(a, Action.RIGHT_CLICK_AIR, null, EquipmentSlot.HAND);
            s.ticks(1);
        }
        check("clicking on the roll with a card in hand says nothing: " + a.chat.stream().filter(l -> l.contains("already")).count(), !a.sees("already rolling"));
        check("...and doesn't use it", a.bag.count(paper) == 1 && !pm.isRolling(a.p));

        fresh.run();
        give(a, Power.EMBER);
        click(a, Action.RIGHT_CLICK_AIR, null, EquipmentSlot.HAND);
        s.ticks(8);
        a.quit();
        s.ticks(40);
        Human back = s.join("Ann", 0, 0);
        s.ticks(10);
        check("leaving right after using a card: it is back: " + back.bag.count(paper) + ", and nothing was rolled: " + pm.get(back.p), back.bag.count(paper) == 2 && pm.get(back.p) == Power.EMBER);

        click(back, Action.RIGHT_CLICK_AIR, null, EquipmentSlot.HAND);
        s.ticks(5);
        back.health = 0;
        s.dropped.clear();
        s.ticks(30);
        check("dying right after using a card: it lies on the ground", s.dropped.size() == 1 && !pm.isRolling(back.p));
        s.respawn(back, 0, 0);
        back.quit();
        quiet("the Reverse Card");
    }

    /** Rolls of every kind, with people who do silly things. */
    private static void rolls() {
        for (String style : List.of("cards", "reel", "awakening", "wheel")) {
            plugin.getConfig().set("roll.style", style);
            for (int k = 0; k < 6; k++) {
                Human a = s.join("Roller" + k, 0, 0);
                s.ticks(5);
                boolean began = plugin.rolls().start(a.p, k == 0 ? Power.EREBUS : k == 1 ? Power.STARFALL : k == 2 ? Power.UMBRA : null);
                check(style + ": the roll begins", began && pm.isRolling(a.p));
                a.health = 20;
                int most = 0;
                for (int i = 0; i < 1500 && pm.isRolling(a.p); i++) {
                    if (k == 3 && i % 7 == 0) plugin.rolls().press(a.p);
                    if (k == 4 && i == 60) plugin.rolls().skip(a.p);
                    if (k == 5 && i == 50) a.p.teleport(new Location(s.world, 500, 64, 500));
                    if (i == 30) a.p.damage(5, (org.bukkit.damage.DamageSource) null);
                    s.ticks(1);
                    most = i;
                }
                check(style + ": nothing hurts somebody who rolls", a.health == 20);
                check(style + ": it is over after " + most + " ticks (" + (k == 5 ? "teleported away" : k == 4 ? "skipped" : "") + ")", !pm.isRolling(a.p) && (k != 5 || most < 55));
                check(style + ": and they know what they have", a.sees(pm.get(a.p).displayName()) || a.sees(pm.get(a.p).displayName().toUpperCase()));
                s.ticks(150);
                check(style + ": nothing is left: " + s.effects() + ", " + a.bars.size() + " bars", s.effects() <= 2 && a.bars.isEmpty());
                a.quit();
                quiet("rolling " + style);
            }
        }
        // in the middle of a roll they walk through a portal, die, leave, or something about the server changes
        String[] what = {"into the nether", "dies", "leaves", "becomes a spectator", "powers are turned off", "powers are turned off in this world", "the resource pack is gone"};
        for (String style : List.of("cards", "reel", "awakening", "wheel")) {
            plugin.getConfig().set("roll.style", style);
            for (int k = 0; k < what.length; k++) {
                for (int when : new int[]{2, 40, 110, 190}) {
                    Human a = s.join("Trouble", 0, 0);
                    s.ticks(35);
                    a.health = 20;
                    if (pm.isRolling(a.p) || !plugin.rolls().start(a.p, when == 190 ? Power.EREBUS : null)) check(style + ": the roll begins", false);
                    Power got = pm.get(a.p);
                    s.ticks(when);
                    boolean still = pm.isRolling(a.p);
                    switch (k) {
                        case 0 -> a.p.teleport(new Location(s.other, 0, 64, 0));
                        case 1 -> a.kill();
                        case 2 -> a.quit();
                        case 3 -> a.set.put("GameMode", GameMode.SPECTATOR);
                        case 4 -> plugin.getConfig().set("plugin.enabled", false);
                        case 5 -> plugin.getConfig().set("disabled-worlds", List.of("world"));
                        default -> s.call(new org.bukkit.event.player.PlayerResourcePackStatusEvent(a.p, UUID.nameUUIDFromBytes("mythicpowers:sounds".getBytes()), org.bukkit.event.player.PlayerResourcePackStatusEvent.Status.DISCARDED));
                    }
                    s.ticks(20);
                    if (k == 1) s.respawn(a, 9, 9);
                    s.ticks(1200);
                    String name = style + ", " + what[k] + " after " + when + " ticks" + (still ? "" : " (it was over)");
                    check(name + ": it is over", !pm.isRolling(a.p));
                    plugin.getConfig().set("plugin.enabled", true);
                    plugin.getConfig().set("disabled-worlds", List.of());
                    s.ticks(150);
                    check(name + ": nothing is left: " + s.effects() + ", " + a.bars.size() + " bars", s.effects() <= 2 && (k == 2 || a.bars.isEmpty()));
                    check(name + ": they have the power it was for: " + pm.get(a.p) + ", " + got, pm.get(a.p) == got);
                    quiet(name);
                    if (k != 2) a.quit();
                    a.set.clear();
                    s.ticks(5);
                }
            }
        }
        plugin.getConfig().set("roll.style", "cards");
        // a villager, a horse, an item frame next to somebody who rolls
        Human a = s.join("Roller", 0, 0);
        s.ticks(5);
        Thing horse = s.mob(1, 1);
        plugin.rolls().start(a.p, null);
        s.ticks(5);
        PlayerInteractEntityEvent on = s.call(new PlayerInteractEntityEvent(a.p, horse.entity, EquipmentSlot.HAND));
        check("somebody who rolls can't get on a horse", on.isCancelled());
        s.things.remove(horse);
        a.quit();
        s.ticks(5);
        // somebody who joins while they look at the "You died!" screen
        plugin.getConfig().set("roll.on-first-join", true);
        Human d = s.join("Ghost", 0, 0);
        d.health = 0;
        s.ticks(200);
        check("a first roll waits for somebody who is dead", !pm.isRolling(d.p) && !pm.has(d.p));
        s.respawn(d, 0, 0);
        s.ticks(60);
        check("...and begins when they are back", pm.isRolling(d.p));
        d.quit();
        plugin.getConfig().set("roll.on-first-join", false);
        s.ticks(5);
        quiet("rolls");
    }

    /** Leaving and coming back doesn't end a silence (2.7.0). */
    private static void silence() {
        Human a = mage("Silent", 0, 0, Power.EMBER);
        pm.silence(a.p, 200);
        a.quit();
        a = s.join("Silent", 0, 0);
        check("still silenced after coming back: " + pm.silenceRemaining(a.p), pm.silenceRemaining(a.p) > 8);
        check("...so nothing can be cast", !cast(a, 1));
        a.quit();
        quiet("silence");
    }

    /** A key that can't cast says why, and the bar stays. */
    private static void keys() {
        Human a = mage("Ann", 0, 0, Power.EMBER);
        s.ticks(10);
        cast(a, 1);
        s.ticks(4);
        a.forget();
        pm.cast(a.p, 1);
        s.ticks(20);
        check("too early: the bar is still there: " + a.hotbar.get(0), a.hotbar.stream().noneMatch(l -> l.contains("cooldown")) && !a.hotbar.isEmpty());
        a.forget();
        pm.setHud(a.p, false);
        pm.cast(a.p, 1);
        s.ticks(4);
        check("too early without the bar: in words " + a.hotbar, a.sees("is on cooldown"));
        pm.setHud(a.p, true);
        s.slowly(24);
        a.set.put("GameMode", GameMode.SPECTATOR);
        a.forget();
        s.ticks(60);
        check("no bar for a spectator", a.hotbar.isEmpty());
        a.set.put("GameMode", GameMode.SURVIVAL);
        // a kill is news at the top of the screen
        pm.setKills(a.p, 1);
        Human b = mage("Bob", 0, 3, Power.GLACIER);
        b.health = 0.5;
        b.p.damage(5, org.bukkit.damage.DamageSource.builder(org.bukkit.damage.DamageType.MAGIC).withCausingEntity(a.p).withDirectEntity(a.p).build());
        s.ticks(2);
        check("a kill: " + a.bars.stream().map(x -> MiniServer.plain(x.name()) + " " + x.progress()).toList(), a.bars.size() == 1 && MiniServer.plain(a.bars.get(0).name()).contains("2/5")
                && Math.abs(a.bars.get(0).progress() - 0.4) < 0.01);
        s.ticks(120);
        check("...which goes by itself", a.bars.isEmpty());
        s.respawn(b, 0, 3);
        b.quit();
        a.quit();
        s.ticks(5);
        quiet("keys");
    }

    /** Presses F this often, with or without sneaking. @return true if one of them swapped what they hold, like in Minecraft */
    private static boolean tapF(Human h, int times, boolean sneak) {
        boolean swapped = false;
        if (sneak) {
            h.set.put("Sneaking", true);
            s.call(new org.bukkit.event.player.PlayerToggleSneakEvent(h.p, true));
        }
        for (int i = 0; i < times; i++) {
            s.slowly(2);
            swapped |= !s.call(new org.bukkit.event.player.PlayerSwapHandItemsEvent(h.p, new ItemStack(Material.DIAMOND_SWORD), new ItemStack(Material.SHIELD))).isCancelled();
        }
        s.slowly(12);
        if (sneak) {
            h.set.put("Sneaking", false);
            s.call(new org.bukkit.event.player.PlayerToggleSneakEvent(h.p, false));
        }
        return swapped;
    }

    /** Hold Shift and tap F one, two or three times. */
    private static void pressing() {
        Human a = mage("Ann", 0, 0, Power.EMBER);
        a.look(0, 20);
        for (int taps = 1; taps <= 3; taps++) {
            pm.resetCooldowns(a.p);
            boolean swapped = tapF(a, taps, true);
            for (int slot = 1; slot <= 3; slot++) check(taps + " taps: ability " + slot + " is " + (slot == taps ? "cast" : "not cast"), pm.remaining(a.p, slot) > 0 == (slot == taps));
            check(taps + " taps: the hands stay as they are", !swapped);
            s.ticks(200);
        }
        pm.resetCooldowns(a.p);
        check("F alone swaps hands, like in Minecraft", tapF(a, 1, false) && pm.remaining(a.p, 1) == 0);
        // somebody without a power, and where powers are off
        plugin.getConfig().set("disabled-worlds", List.of("world"));
        check("Shift + F swaps hands where powers are off", tapF(a, 1, true) && pm.remaining(a.p, 1) == 0);
        plugin.getConfig().set("disabled-worlds", List.of());
        a.quit();
        s.ticks(300);
        quiet("pressing keys");
    }

    private static void slay(Human killer, Human victim) {
        victim.health = 0.5;
        victim.p.damage(5, org.bukkit.damage.DamageSource.builder(org.bukkit.damage.DamageType.MAGIC).withCausingEntity(killer.p).withDirectEntity(killer.p).build());
        s.respawn(victim, 0, 3);
    }

    /** Player kills unlock the second ability and the ultimate, each player only once in a while. */
    private static void kills() {
        Human a = mage("Slayer", 0, 0, Power.EMBER);
        pm.setKills(a.p, 0);
        List<Human> others = new ArrayList<>();
        for (int i = 0; i < 20; i++) others.add(mage("Victim" + i, 0, 3, Power.GLACIER));
        check("at first only ability 1", cast(a, 1) && !cast(a, 2) && !cast(a, 3));
        for (int i = 0; i < 20; i++) {
            if (i == 5) check("5 kills: ability 2", cast(a, 2) && !cast(a, 3));
            a.forget();
            slay(a, others.get(i));
            if (i == 4) check("...and it says so: " + a.titles + a.chat, a.sees("Firebreath"));
            if (i == 2) {
                slay(a, others.get(i));
                check("the same player again doesn't count: " + pm.kills(a.p), pm.kills(a.p) == 3 && a.sees("too recently"));
            }
        }
        check("20 kills: " + pm.kills(a.p) + ", the ultimate", pm.kills(a.p) == 20 && cast(a, 3));
        check("a streak of 20 on the bar", plugin.stats().streak(a.p) == 20);
        a.kill();
        check("...which ends when they die", plugin.stats().streak(a.p) == 0 && pm.kills(a.p) == 20);
        s.respawn(a, 0, 0);
        for (Human o : others) o.quit();
        a.quit();
        s.ticks(300);
        quiet("kills");
    }

    /** Whom you trust your abilities never hurt or move. */
    private static void trust() {
        Human a = mage("Ann", 0, 0, Power.EMBER), b = s.join("Bob", 0, 5);
        a.look(0, 12);
        s.run(a, "trust", "Bob");
        int hurt = 0, moved = 0;
        for (Power power : Power.values()) {
            for (int slot = 1; slot <= 3; slot++) {
                give(a, power);
                a.put(new Location(s.world, 0, 64, 0, 0, 12));
                s.respawn(b, 0, 5);
                b.v.zero();
                cast(a, slot);
                s.ticks(110);
                if (b.health < 20) hurt++;
                if (b.at().distance(new Location(s.world, 0, 64, 5)) > 0.6) moved++;
            }
        }
        check("150 abilities at somebody who is trusted: " + hurt + " hurt them, " + moved + " moved them", hurt == 0 && moved == 0);
        s.run(a, "untrust", "Bob");
        give(a, Power.EMBER);
        a.put(new Location(s.world, 0, 64, 0, 0, 12));
        s.respawn(b, 0, 5);
        cast(a, 1);
        s.ticks(30);
        check("and after /power untrust they are hurt again", b.health < 20);
        a.quit();
        b.quit();
        s.ticks(300);
        quiet("trust");
    }

    private static void press(Human h, int slot, ClickType click) {
        s.call(new InventoryClickEvent(h.view, InventoryType.SlotType.CONTAINER, slot, click, InventoryAction.PICKUP_ALL));
    }

    /** Clicks on everything in every menu, for long, and nothing can ever be taken out. */
    private static void menus() {
        Random random = new Random(7);
        ClickType[] clicks = {ClickType.LEFT, ClickType.LEFT, ClickType.LEFT, ClickType.RIGHT, ClickType.SHIFT_LEFT, ClickType.SHIFT_RIGHT, ClickType.NUMBER_KEY, ClickType.DROP, ClickType.DOUBLE_CLICK};
        Map<String, Integer> seen = new TreeMap<>();
        for (int round = 0; round < 2; round++) {
            Human a = mage("Menu" + round, 0, 0, Power.EREBUS);
            a.op = round == 1;
            Human b = mage("Bob", 0, 3, Power.EMBER);
            boolean taken = false, put = false;
            // (in the first round without the dark look of 2.7.0, like for players without the resource pack)
            plugin.getConfig().set("hud.menus", round == 1);
            int empty = 0;
            List<String[]> doors = List.of(new String[]{}, new String[]{"keybinds"}, new String[]{"trust"}, new String[]{"recipe"}, new String[]{"config"}, new String[]{"settings"},
                    new String[]{"config", "power", "erebus"}, new String[]{"config", "search", "damage"}, new String[]{"config", "changes"}, new String[]{"config", "problems"}, new String[]{"config", "hud"});
            for (int i = 0; i < (round == 0 ? 500 : 1800); i++) {
                if (MiniServer.menu(a) == null) {
                    if (pm.isRolling(a.p)) s.ticks(400);
                    if (!pm.has(a.p)) give(a, Power.EREBUS);
                    s.run(a, doors.get(random.nextInt(doors.size())));
                    s.ticks(2);
                    continue;
                }
                seen.merge(MiniServer.title(a).replaceAll("[\\uE000-\\uF8FF]", "").replaceAll("[0-9/]+", "#").trim(), 1, Integer::sum);
                for (ItemStack x : MiniServer.menu(a).slots()) if (x == null) empty++;
                // nothing of theirs can be put into a menu either: with shift from their own things, with a number key, or by drawing
                ClickType with = clicks[random.nextInt(clicks.length)];
                InventoryClickEvent own = new InventoryClickEvent(a.view, InventoryType.SlotType.CONTAINER, 54 + random.nextInt(36), with, InventoryAction.MOVE_TO_OTHER_INVENTORY);
                InventoryDragEvent drag = new InventoryDragEvent(a.view, null, new ItemStack(Material.DIRT), false, Map.of(random.nextInt(54), new ItemStack(Material.DIRT)));
                String was = MiniServer.title(a);
                s.call(own);
                s.call(drag);
                if (!own.isCancelled() || !drag.isCancelled()) {
                    if (!put) System.out.println("  something can be put into \"" + was + "\" (" + own.isCancelled() + ", " + drag.isCancelled() + ")");
                    put = true;
                }
                if (MiniServer.menu(a) == null) continue;
                int slot = random.nextInt(MiniServer.menu(a).slots().length);
                ItemStack it = MiniServer.menu(a).slots()[slot];
                if (it == null || MiniServer.name(it).isBlank()) continue;
                InventoryClickEvent e = new InventoryClickEvent(a.view, InventoryType.SlotType.CONTAINER, slot, clicks[random.nextInt(clicks.length)], InventoryAction.PICKUP_ALL);
                s.call(e);
                if (!e.isCancelled()) taken = true;
                s.ticks(2);
                if (!s.problems().isEmpty()) System.out.println("  after a click on \"" + MiniServer.name(it) + "\"");
                quiet("a click in a menu");
            }
            check("nothing can be taken out of a menu", !taken);
            check("nothing can be put into one", !put);
            check(round == 0 ? "the old look has glass between the buttons" : "the dark look has nothing between the buttons", (empty > 0) == (round == 1 && plugin.sounds().skillBar(a.p)));
            b.quit();
            a.quit();
            s.ticks(10);
        }
        check("the menus were all open: " + seen.keySet(), seen.size() > 25);
        System.out.println("  " + seen.size() + " different menus were open");
    }

    /** Every command, right and wrong, by players and admins. */
    private static void commands() {
        Random random = new Random(3);
        plugin.reloadAll();
        Human a = mage("Ann", 0, 0, Power.EMBER);
        Human b = mage("Bob", 0, 3, Power.GLACIER);
        List<String> first = List.of("help", "info", "list", "cast", "choose", "keybinds", "trust", "untrust", "trusted", "hud", "roll", "recipe", "pack", "version", "stats", "top", "reroll", "set",
                "reset", "resetcd", "resetpicks", "kills", "reload", "settings", "givecard", "config", "plugin", "nonsense", "keys", "sounds");
        List<String> more = List.of("Bob", "Ann", "Nobody", "1", "2", "3", "99", "-5", "x", "erebus", "ember", "set", "on", "off", "toggle", "list", "enable", "disable", "world", "keys", "kills", "streak",
                "damage", "hud", "power", "search", "status", "");
        for (int round = 0; round < 2; round++) {
            a.op = round == 1;
            for (int i = 0; i < 700; i++) {
                List<String> words = new ArrayList<>(List.of(first.get(random.nextInt(first.size()))));
                for (int k = random.nextInt(4); k > 0; k--) words.add(more.get(random.nextInt(more.size())));
                String[] line = words.toArray(String[]::new);
                s.run(a, line);
                try {
                    s.power.getTabCompleter().onTabComplete(a.p, s.power, "power", line);
                } catch (RuntimeException ex) {
                    s.errors.add(ex);
                }
                if (i % 9 == 0) s.ticks(3);
                quiet("/power " + String.join(" ", words));
            }
        }
        a.op = true;
        s.run(a, "plugin", "on");
        s.run(a, "settings", "enable", "world");
        s.ticks(900);
        a.forget();
        pm.setHudKeys(a.p, true);
        s.run(a, "hud", "keys");
        check("/power hud keys: " + a.chat, a.sees("keys") && !pm.hudKeys(a.p));
        a.forget();
        s.run(a, "stats", "bOB");
        check("/power stats knows how a name is written: " + a.chat.get(0), a.sees("Statistics of Bob"));
        b.health = 0;
        a.forget();
        s.run(a, "reroll", "Bob");
        check("/power reroll for somebody who is dead: " + a.chat, a.sees("is dead right now") && !pm.isRolling(b.p));
        s.respawn(b, 0, 3);
        b.quit();
        quiet("commands");
    }

    /** The server stops or reloads: no menu stays open, no effect stays, a used card comes back (2.7.0). */
    private static void stop(Path home) throws Exception {
        Human a = s.join("Ann", 0, 0);
        give(a, Power.EREBUS);
        s.run(a);
        s.ticks(2);
        check("a menu is open: " + MiniServer.title(a), MiniServer.menu(a) != null);
        Human c = mage("Card", 5, 5, Power.EMBER);
        c.bag.slots()[0] = plugin.rerollCard().create(1);
        click(c, Action.RIGHT_CLICK_AIR, null, EquipmentSlot.HAND);
        s.ticks(3);
        Human r = s.join("Roller", 9, 9);
        plugin.rolls().start(r.p, null);
        s.ticks(20);
        s.stop();
        check("the menu is closed", MiniServer.menu(a) == null);
        check("the card is back", c.bag.count(plugin.rerollCard().create(1).getType()) == 1);
        check("no effect stays: " + s.effects(), s.effects() == 0);
        check("no bar stays", r.bars.isEmpty() && a.bars.isEmpty());
        check("the statistics are saved", Files.exists(home.resolve("stats.yml")));
        quiet("stopping");
    }
}
