package com.mythicpowers.fx;

import com.mythicpowers.MythicPowers;
import com.mythicpowers.power.Power;
import com.mythicpowers.power.PowerManager;
import com.mythicpowers.power.Theme;
import org.bukkit.Bukkit;
import org.bukkit.Color;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Sound;
import org.bukkit.SoundCategory;
import org.bukkit.entity.Entity;
import org.bukkit.entity.ItemDisplay;
import org.bukkit.entity.Minecart;
import org.bukkit.entity.Player;
import org.bukkit.metadata.MetadataValue;
import org.bukkit.potion.PotionEffectType;
import org.bukkit.util.Transformation;
import org.joml.Quaternionf;
import org.joml.Vector3f;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.logging.Level;

/**
 * The orb of your power (its own 3D orb since 2.1.0, see Heads) that is with you all the time.
 * <p>
 * 2.2.0: there is ONE orb. It floats at your left side (vfx.aura-orb-side), it never turns around itself, and it points the
 * way you look. It bobs up and down a little and reacts to what you do:
 *  - it flies out of you when it appears, and comes closer while you sneak
 *  - every cast throws it forward for a moment (an ultimate further, higher and bigger)
 *  - when an ability is ready again it pops, with a soft chime only you hear, and it pops bigger when you unlock one
 *    (vfx.aura-orb-cooldowns, vfx.aura-orb-chime)
 *  - it leaves a stream of light behind it while you run or fly
 * <p>
 * From 1.37.0 to 2.1.0 several orbs (vfx.aura-orbs) circled every player, every power in its own pattern (Orbit), each orb
 * one of the abilities. vfx.aura-orb-style: circle brings them back: the second half of this class.
 * <p>
 * No orb rides on its player: since 1.21.10 a player that something rides can't be teleported to another world, which would
 * break other plugins' /spawn, /home and so on. Every orb stands at the player's feet instead, with its place as a part of
 * its shape, and is sent after them (for the orb at their side see lead).
 */
public final class Aura {

    /** What one of a player's abilities is doing right now. */
    private enum Charge { READY, COOLING, ASLEEP }

    private static final long LONG_AGO = -1_000_000L;

    /** Runs (2 ticks each) an orb takes to fly out of the player when it appears. */
    private static final int BIRTH = 5;

    /** How long a cast moves an orb, in runs: an ability, an ultimate. */
    private static final int FLARE = 6;
    private static final int ULT_FLARE = 12;

    /** How long an orb stays popped (bigger) when an ability is ready again, in runs. */
    private static final int POP = 2;

    /** What a player's orb (or orbs) is made of, and what it reacts to: their abilities and their last cast. */
    private static class State {
        final Power power;
        final List<ItemDisplay> displays;
        /** The run it appeared: it flies out of the player first (BIRTH). */
        final long born;
        /** How fast the player moves sideways, in blocks per tick. */
        double speed;
        /** Each slot's state; null until they are first read. */
        final Charge[] charge = new Charge[Power.SLOTS];
        /** The run each slot was ready again (its orb pops) and the run it was unlocked (it pops bigger). */
        final long[] readyAt = new long[Power.SLOTS];
        final long[] wokeAt = new long[Power.SLOTS];
        /** The player's kills at the last read, to tell an unlock from the end of a silence. */
        int kills;
        /** The last cast: the run it began, whether it was the ultimate, and how far earlier casts whirled circling orbs. */
        long flareAt = LONG_AGO;
        boolean ultFlare;
        double whirled;

        State(Power power, List<ItemDisplay> displays, long born) {
            this.power = power;
            this.displays = displays;
            this.born = born;
            Arrays.fill(readyAt, LONG_AGO);
            Arrays.fill(wokeAt, LONG_AGO);
        }
    }

    private final MythicPowers plugin;
    private final Map<UUID, State> orbs = new HashMap<>();

    public Aura(MythicPowers plugin) {
        this.plugin = plugin;
        Bukkit.getScheduler().runTaskTimer(plugin, this::leadAll, 1L, 1L);
    }

    // ------------------------------------------------------------------ settings

    /** True for one orb at the player's side (vfx.aura-orb-style: side, the default), false for orbs that circle them. */
    public boolean beside() {
        return !"circle".equalsIgnoreCase(plugin.getConfig().getString("vfx.aura-orb-style", "side").trim());
    }

    /** Which side the orb floats at (vfx.aura-orb-side): 1 = the player's left, -1 = their right. */
    private int hand() {
        return "right".equalsIgnoreCase(plugin.getConfig().getString("vfx.aura-orb-side", "left").trim()) ? -1 : 1;
    }

    /** How high the orb at the side floats above the feet of a player who stands, in blocks (vfx.aura-orb-height). */
    private double height() {
        return clamp(plugin.getConfig().getDouble("vfx.aura-orb-height", 1.45), 0, 4);
    }

    /** How big an orb is (vfx.aura-orb-size). */
    private float size() {
        return (float) clamp(plugin.getConfig().getDouble("vfx.aura-orb-size", 0.65), 0.05, 2.0);
    }

    /** How far from the player's middle an orb floats, in blocks (vfx.aura-orb-distance). */
    private double distance() {
        return clamp(plugin.getConfig().getDouble("vfx.aura-orb-distance", 0.85), 0.3, 5.0);
    }

    /** How many orbs circle each player (vfx.aura-orbs, 1 to 12), the same for every power (only with style circle). */
    private int count() {
        return Math.max(1, Math.min(12, plugin.getConfig().getInt("vfx.aura-orbs", 3)));
    }

    /** vfx.aura-orb-cooldowns: an orb pops when an ability is ready again. */
    private boolean react() {
        return plugin.getConfig().getBoolean("vfx.aura-orb-cooldowns", true);
    }

    /** vfx.aura-orb-glow (1.45.0, off by default): a glowing outline around orbs (only with vfx.glow-outlines). */
    private boolean orbGlow() {
        return plugin.getConfig().getBoolean("vfx.aura-orb-glow", false) && plugin.getConfig().getBoolean("vfx.glow-outlines", true);
    }

    // ------------------------------------------------------------------ every 2 ticks

    /**
     * Called every 2 ticks (one run) for each player that has a power, in a world where powers are on.
     * @param vanished true if the player is hidden by a vanish plugin (see vanished)
     */
    public void tick(Player p, Power power, long tick, boolean vanished) {
        boolean hidden = vanished
                || !plugin.getConfig().getBoolean("vfx.aura-shards", true)
                || p.isDead()
                || p.getGameMode() == GameMode.SPECTATOR
                || p.hasPotionEffect(PotionEffectType.INVISIBILITY);
        if (hidden) {
            remove(p);
            return;
        }
        if (beside()) tickBeside(p, power, tick);
        else tickCircle(p, power, tick);
    }

    /**
     * Looks at the player's three abilities (ready, recharging or asleep) and reacts to what changed since the last look:
     * one that was just cast starts a flare, one that is ready again makes its orb pop (with a chime only the player
     * hears), one that was just unlocked makes it pop bigger.
     */
    private void readCharges(Player p, Power power, State o, long tick, boolean react) {
        PowerManager pm = plugin.powers();
        int kills = pm.kills(p);
        boolean silenced = pm.silenceRemaining(p) > 0;
        boolean first = o.charge[0] == null;
        int chime = 0;
        for (int slot = 1; slot <= Power.SLOTS; slot++) {
            int s = slot - 1;
            int need = pm.requiredKills(power, slot);
            int number = pm.chosen(p, slot);
            Charge c;
            if (number == 0 || kills < need || !pm.abilityEnabled(power, number) || silenced) {
                // locked, turned off, not chosen yet, or the player is silenced
                c = Charge.ASLEEP;
            } else {
                c = pm.remaining(p, slot) > 0 ? Charge.COOLING : Charge.READY;
            }
            Charge was = o.charge[s];
            o.charge[s] = c;
            if (first || was == c) continue;
            if (was == Charge.READY && c == Charge.COOLING) {
                // just cast (the orb at a player's side knows it already: cast)
                if (tick - o.flareAt > 3) startFlare(o, tick, Power.isUltimateSlot(slot));
            } else if (c == Charge.READY) {
                o.readyAt[s] = tick;
                if (was == Charge.ASLEEP && o.kills < need) {
                    // just unlocked (the unlock has its own sound and title)
                    o.wokeAt[s] = tick;
                } else {
                    // recharged, or the silence is over
                    chime = Math.max(chime, slot);
                }
            }
        }
        o.kills = kills;
        if (chime > 0 && react && plugin.getConfig().getBoolean("vfx.aura-orb-chime", true)) chime(p, chime);
    }

    /** A soft chime only the player hears: one of their abilities is ready again (the ultimate rings deeper). */
    private static void chime(Player p, int slot) {
        Location at = p.getLocation();
        if (Power.isUltimateSlot(slot)) {
            Sounds.playTo(p, at, Sound.BLOCK_AMETHYST_BLOCK_RESONATE, SoundCategory.PLAYERS, 0.8f, 1.1f);
            Sounds.playTo(p, at, Sound.BLOCK_AMETHYST_BLOCK_CHIME, SoundCategory.PLAYERS, 1.0f, 1.3f);
        } else {
            Sounds.playTo(p, at, Sound.BLOCK_AMETHYST_BLOCK_CHIME, SoundCategory.PLAYERS, 0.9f, slot == 1 ? 1.5f : 1.75f);
        }
    }

    /** A cast begins at that run. */
    private static void startFlare(State o, long tick, boolean ult) {
        o.whirled = whirl(o, tick);
        o.flareAt = tick;
        o.ultFlare = ult;
    }

    /** How far into a cast's flare the orb is at run t: 0 = not at all, 1 = all the way (it goes out and comes back). */
    private static double flare(State o, double t) {
        double u = (t - o.flareAt) / (o.ultFlare ? ULT_FLARE : FLARE);
        return u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u);
    }

    /** How much bigger an orb is at run t because its ability is ready again (1 = not at all): a short pop. */
    private static double popped(double t, long ready, long woke) {
        if (t >= woke && t <= woke + POP + 1) return 1.35;
        return t >= ready && t <= ready + POP ? 1.2 : 1;
    }

    /**
     * The power says something to its player (2.3.0, chat.FirstWords): the orb at their side swells a little with every
     * syllable (1 to 12 of them). Orbs that circle a player (vfx.aura-orb-style) don't.
     */
    public void speak(Player p, int syllables) {
        if (!(orbs.get(p.getUniqueId()) instanceof Beside o)) return;
        // its shape is sent every other run while it is lively (tickBeside): the pulse starts in one of those runs
        long from = o.run + 1;
        if (Math.floorMod(from + o.phase, 2) != 0) from++;
        o.talkFrom = from;
        o.talkTo = from + 4L * Math.max(1, Math.min(12, syllables));
    }

    /** How much bigger an orb is at run t because it is talking (1 = not at all): one soft pulse every 8 ticks. */
    private static double talking(Beside o, double t) {
        return t <= o.talkFrom || t >= o.talkTo ? 1 : 1 + 0.06 * (1 - Math.cos((t - o.talkFrom) * Math.PI / 2));
    }

    /** A little burst of light where an orb pops (a big one when its ability was just unlocked). */
    private void burst(Location at, Theme t, boolean woke) {
        if (woke) {
            plugin.displays().flash(at, t.accent(), 0.7f, 6);
            plugin.displays().burst(at, t, 8, 0.9, 9);
        } else {
            plugin.displays().burst(at, t, 4, 0.45, 7);
        }
    }

    private static double clamp(double v, double lo, double hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    /**
     * True if the player is hidden by a vanish plugin (SuperVanish, PremiumVanish, EssentialsX... mark them "vanished")
     * or some other player can't see them. Their orbs and sparks would give them away, so those are not shown.
     */
    public static boolean vanished(Player p) {
        for (MetadataValue v : p.getMetadata("vanished")) {
            if (v.asBoolean()) return true;
        }
        for (Player other : Bukkit.getOnlinePlayers()) {
            if (other != p && !other.canSee(p)) return true;
        }
        return false;
    }

    /** True if something removed an orb, or it is in another world or far away (a teleport): then it is made again. */
    private static boolean broken(State o, Location feet) {
        for (ItemDisplay d : o.displays) {
            if (!d.isValid() || !d.getWorld().equals(feet.getWorld()) || d.getLocation().distanceSquared(feet) > 144) return true;
        }
        return false;
    }

    /** A new orb: a speck in the middle of the player, turned like the orb will be, that flies out to its place (BIRTH). */
    private ItemDisplay speck(Player p, Power power, Location feet, Quaternionf turned) {
        ItemDisplay d = plugin.displays().orb(feet, power, 0.001f, 0, turned);
        // Displays.orb outlines it in the power's colour; these don't glow unless vfx.aura-orb-glow is on
        if (!orbGlow()) d.setGlowing(false);
        d.setTransformation(new Transformation(new Vector3f(0f, (float) (p.getHeight() * 0.55), 0f), turned,
                new Vector3f(0.001f, 0.001f, 0.001f), new Quaternionf()));
        return d;
    }

    public void remove(Player p) {
        State o = orbs.remove(p.getUniqueId());
        if (o == null) return;
        for (ItemDisplay d : o.displays) plugin.displays().remove(d);
    }

    public void removeAll() {
        for (State o : orbs.values()) {
            for (ItemDisplay d : o.displays) plugin.displays().remove(d);
        }
        orbs.clear();
    }

    // ------------------------------------------------------------------ one orb at the player's side (2.2.0)

    /** Ticks a player's own game takes to glide their orb to its next place. */
    private static final int OWN_GLIDE = 2;

    /**
     * How many ticks a player's own view of their orb is sent ahead of them, on top of their ping (see lead). 2 would be
     * exact; a little less keeps the orb out of their first-person view when they stop.
     */
    private static final double LEAD = 1.5;

    /**
     * How far in front of the player's middle the orb floats, in blocks: right beside the shoulder. (Any further forward it
     * shows up at the edge of their own first-person view whenever they change direction.)
     */
    private static final double FRONT = -0.1;

    /** Runs between two shapes of the orb while nothing happens: its client glides it from one to the next. */
    private static final int CALM = 5;

    /** Where and how big the orb is in one run: which side, how far out, how high up, its size, and if it pops (react). */
    private record Pose(int hand, double out, double up, float size, boolean react) {}

    /** The orb at a player's side: two displays that look the same, one for everybody else and one for the player (lead). */
    private static final class Beside extends State {
        final ItemDisplay shared;
        final ItemDisplay own;
        /** A number of its own (0 to 9), so that not every orb on the server is sent its shape in the same tick. */
        final int phase;
        /** Where the two were last sent. */
        Location sharedAt;
        Location ownAt;
        /** How many ticks everybody else's games glide it for. */
        int glide;
        /** The last run, and how the orb was in it. */
        long run;
        Pose pose;
        /** How far out and how high up it was last sent. */
        double out = -1;
        double up = -1;
        /** The player's feet at the last tick, and how fast they have been going lately, in blocks per tick. */
        double x;
        double y;
        double z;
        double vx;
        double vy;
        double vz;
        /** How fast they rose or fell in their last step alone (a jump turns around too fast for an average). */
        double hop;
        /** The steps that came in since the last tick (stepped): one per tick of the player's game, but never on the dot. */
        int steps;
        /** How many steps more than ticks have come in since they started to run, what that is on average, and if one is late. */
        double early;
        double usual;
        boolean late;
        /** What outline it was last sent. */
        boolean glowing;
        int glowRgb;
        /** The runs in which it talks (speak). */
        long talkFrom = LONG_AGO;
        long talkTo = LONG_AGO;

        Beside(Power power, ItemDisplay shared, ItemDisplay own, Location feet, long born, int phase) {
            super(power, List.of(shared, own), born);
            this.shared = shared;
            this.own = own;
            this.phase = phase;
            this.x = feet.getX();
            this.y = feet.getY();
            this.z = feet.getZ();
            // Displays.orb gives it an outline in the power's colour only while vfx.glow-outlines is on (see speck)
            this.glowing = shared.isGlowing();
            this.glowRgb = glowing ? power.theme().rawPrimary().asRGB() : -1;
        }
    }

    /** One run of the orb at a player's side. */
    private void tickBeside(Player p, Power power, long tick) {
        // (feet keeps the player's yaw: the orb points where they look, but stays level)
        Location feet = p.getLocation();
        feet.setPitch(0f);
        boolean react = react();
        Pose f = pose(p, react);
        Beside o;
        if (orbs.get(p.getUniqueId()) instanceof Beside b && b.power == power && !broken(b, feet)) {
            o = b;
        } else {
            remove(p);
            o = appear(p, power, feet, tick, f);
        }
        o.run = tick;
        o.pose = f;
        // every 4 ticks (every other run): a look at their abilities
        if (tick % 2 == 0 || o.charge[0] == null) readCharges(p, power, o, tick, react);

        // everybody else's view of it: every 2 ticks, or every 4 and a little ahead while the server is busy (Displays.load)
        int load = plugin.displays().load();
        int every = load >= 1 ? 2 : 1;
        if (tick % every == 0) {
            int glide = every * 2 + 1;
            if (o.glide != glide) {
                o.shared.setTeleportDuration(glide);
                o.glide = glide;
            }
            double ahead = (every - 1) * 2;
            o.sharedAt = move(o.shared, o.sharedAt, feet.clone().add(clamp(o.vx * ahead, -6, 6), 0, clamp(o.vz * ahead, -6, 6)));
        }

        if (tick == o.born + 1) shape(o, tick + BIRTH, BIRTH * 2, f);
        if (tick <= o.born + BIRTH) return;

        // its shape (its place next to the player and its size): at once when something happens, else now and then
        long ready = react ? latest(o.readyAt) : LONG_AGO;
        boolean lively = tick < o.flareAt + (o.ultFlare ? ULT_FLARE : FLARE) || tick <= ready + 5 || tick <= o.talkTo;
        int step = (lively ? 2 : CALM) * every;
        if (o.flareAt == tick || ready == tick) {
            shape(o, tick + 1.5, 3, f);
        } else if (Math.abs(f.out() - o.out) + Math.abs(f.up() - o.up) > 0.02) {
            // they sneak, swim, fly with an elytra, or stand up again
            shape(o, tick + 2, 4, f);
        } else if ((tick + o.phase) % step == 0) {
            shape(o, tick + step, step * 2, f);
        }

        Theme t = power.theme();
        if (ready == tick) burst(around(feet, place(o, tick + 1.5, f)), t, latest(o.wokeAt) == tick);
        // while the player runs or flies it leaves a stream of light behind (none while the server is overloaded). Everybody
        // else's game shows the player and their orb 2 to 3 ticks late, so that is where the light starts
        if (load < 2 && o.speed > 0.15 && tick % (o.speed > 0.35 ? 1 : 2) == 0) {
            Location behind = around(feet, place(o, tick, f)).subtract(o.vx * 3, o.vy * 3, o.vz * 3);
            plugin.displays().sprite(behind, tick % 4 < 2 ? t.primary() : t.accent(), 170, 0.12f, 8);
        }
    }

    /** Where the orb belongs right now: lower while the player sneaks, swims or flies with an elytra, further out for a giant. */
    private Pose pose(Player p, boolean react) {
        double out = distance() * clamp(p.getWidth() / 0.6, 0.5, 4) * (p.isSneaking() ? 0.85 : 1);
        return new Pose(hand(), out, height() * p.getHeight() / 1.8, size(), react);
    }

    /** Makes the orb for a player's side. */
    private Beside appear(Player p, Power power, Location feet, long tick, Pose f) {
        ItemDisplay shared = speck(p, power, feet, facing(power, f.hand()));
        ItemDisplay own = speck(p, power, feet, facing(power, f.hand()));
        // the player doesn't see the first one, and nobody but the player sees the second one
        p.hideEntity(plugin, shared);
        own.setVisibleByDefault(false);
        p.showEntity(plugin, own);
        own.setTeleportDuration(OWN_GLIDE);
        Beside o = new Beside(power, shared, own, feet, tick, Math.floorMod(p.getUniqueId().hashCode(), 10));
        orbs.put(p.getUniqueId(), o);
        return o;
    }

    /**
     * Where the orb is at run t as its player sees it from their feet: x = to their left, y = up, z = in front of them. It
     * bobs up and down a little, and a cast throws it forward.
     */
    private static Vector3f place(Beside o, double t, Pose f) {
        double flare = flare(o, t);
        double up = f.up() + 0.05 * Math.sin(t * 0.21) + (o.ultFlare ? 0.25 : 0.05) * flare;
        double front = FRONT + (o.ultFlare ? 0.55 : 0.3) * flare;
        return new Vector3f((float) (f.hand() * f.out()), (float) up, (float) front);
    }

    /** Such a place next to a player (see place) in the world, turned the way they look. */
    private static Location around(Location feet, Vector3f v) {
        double a = Math.toRadians(feet.getYaw());
        double cos = Math.cos(a);
        double sin = Math.sin(a);
        return new Location(feet.getWorld(), feet.getX() + v.x * cos - v.z * sin, feet.getY() + v.y,
                feet.getZ() + v.x * sin + v.z * cos);
    }

    /**
     * How an orb is turned next to its player. The front of every design (sounds/orbs.html) points forward by itself. These
     * four are drawn from the side, so they get a quarter turn: the lamp's spout, the wave, the anvil's horn and the
     * hammer's head point forward. (The preview on that page has the same turns: Worn.facing.) The orbs of abilities get
     * them too (Displays.facing).
     */
    static Quaternionf facing(Power power, int hand) {
        float quarter = (float) (Math.PI / 2);
        return switch (power) {
            case DJINN, TORRENT, FORGE -> new Quaternionf().rotateY(-quarter);
            // the side with the rune points away from the player
            case ODINSON -> new Quaternionf().rotateY(quarter * hand);
            default -> new Quaternionf();
        };
    }

    /** Gives the orb its shape at run t, in everyone's view alike, and lets their games glide it there over `ticks` ticks. */
    private void shape(Beside o, double t, int ticks, Pose f) {
        double grow = (1 + (o.ultFlare ? 0.5 : 0.25) * flare(o, t)) * talking(o, t);
        if (f.react()) grow *= popped(t, latest(o.readyAt), latest(o.wokeAt));
        float scale = (float) (f.size() * grow);
        o.out = f.out();
        o.up = f.up();
        boolean glow = orbGlow();
        Color outline = o.power.theme().rawPrimary();
        for (ItemDisplay d : o.displays) {
            d.setInterpolationDelay(0);
            d.setInterpolationDuration(ticks);
            d.setTransformation(new Transformation(place(o, t, f), facing(o.power, f.hand()), new Vector3f(scale, scale, scale),
                    new Quaternionf()));
            if (glow != o.glowing) d.setGlowing(glow);
            if (glow && outline.asRGB() != o.glowRgb) d.setGlowColorOverride(outline);
        }
        o.glowing = glow;
        if (glow) o.glowRgb = outline.asRGB();
    }

    /** Sends a display to its next place, unless it is as good as there already. Returns the place it was last sent to. */
    private static Location move(ItemDisplay d, Location was, Location to) {
        if (was != null && was.distanceSquared(to) < 1.0E-4) {
            float turned = Math.abs(((to.getYaw() - was.getYaw()) % 360 + 540) % 360 - 180);
            if (turned < 0.7f) return was;
        }
        d.teleport(to);
        return to;
    }

    /** Every tick: every player's own view of the orb at their side goes along with them (see lead). */
    private void leadAll() {
        for (Map.Entry<UUID, State> en : orbs.entrySet()) {
            if (!(en.getValue() instanceof Beside o)) continue;
            Player p = Bukkit.getPlayer(en.getKey());
            // (gone, or in another world: the next run takes the orb away or makes it again)
            if (p == null || !o.own.isValid() || !o.own.getWorld().equals(p.getWorld())) continue;
            try {
                lead(p, o);
            } catch (RuntimeException ex) {
                // one player's error never stops the orbs of everyone after them (like in HudTask)
                if (!leadFailed) {
                    plugin.getLogger().log(Level.WARNING, "The orb of " + p.getName() + " couldn't follow them (shown once)", ex);
                }
                leadFailed = true;
            }
        }
    }

    /** True once an orb couldn't follow its player: that is written to the log only once, not 20 times a second. */
    private boolean leadFailed;

    /** A player's game told the server about another step of theirs (PlayerListener): see lead. */
    public void stepped(Player p) {
        if (orbs.get(p.getUniqueId()) instanceof Beside o) o.steps++;
    }

    /**
     * Sends a player's own view of their orb to where they will be when it gets there.
     * <p>
     * A player's own game shows them where they are right now. The server hears about that a moment later, its answer takes
     * another moment, and then the game glides the orb there: 2 ticks and their ping in all, more than half a block at a
     * run. So the orb they see is sent that far ahead, every tick, as if they keep going. Everybody else's game shows the
     * player late, and an orb that is sent to where the player is just as late, so that one must not be ahead. One orb can't
     * be right for both, so there are two, and everyone sees only theirs.
     * <p>
     * A player's game sends one step per tick, but over the internet some ticks bring none and the next one two. So the
     * steps are counted: that gives their true speed, and how much earlier or later than usual the last one came in, which
     * is taken off the lead. Without that the orb would shake while they run.
     */
    private static void lead(Player p, Beside o) {
        Location feet = p.getLocation();
        double mx = feet.getX() - o.x;
        double my = feet.getY() - o.y;
        double mz = feet.getZ() - o.z;
        o.x = feet.getX();
        o.y = feet.getY();
        o.z = feet.getZ();
        int steps = o.steps;
        o.steps = 0;
        // (nothing came from their game, but they moved: something else moves them, like a minecart)
        if (steps == 0 && mx * mx + mz * mz > 1 / 256.0) steps = 1;
        int most = Math.max(1, steps);
        if (Math.hypot(mx, mz) > (p.isGliding() ? 5 : 2.5) * most || Math.abs(my) > 5 * most) {
            // a teleport or a blink, not a run: no guessing then
            o.vx = 0;
            o.vy = 0;
            o.vz = 0;
            o.hop = 0;
            o.early = 0;
            o.usual = 0;
        } else if (steps > 0) {
            double fresh = 1 - Math.pow(0.5, steps);
            o.vx += (mx / steps - o.vx) * fresh;
            o.vy += (my / steps - o.vy) * fresh;
            o.vz += (mz / steps - o.vz) * fresh;
            o.hop = my / steps;
            o.early += steps - 1;
            o.late = false;
        } else if ((o.speed > 0.12 || Math.abs(o.hop) > 0.3) && !o.late) {
            // nobody stops dead from a run: their step only gets here a moment late, so the orb keeps going for this tick
            o.early--;
            o.late = true;
        } else {
            // they stand
            o.vx /= 2;
            o.vy /= 2;
            o.vz /= 2;
            o.hop = 0;
            o.early = 0;
            o.usual = 0;
        }
        o.usual += (o.early - o.usual) * 0.1;
        o.speed = Math.hypot(o.vx, o.vz);
        boolean carried = carried(p);
        double ticks = carried ? -2 : LEAD + clamp(p.getPing() / 50.0, 0, 6) + clamp(o.usual - o.early, -1.5, 1.5);
        // up and down: in a jump only a little (it turns around fast), in a long fall or in flight all the way
        double up = carried || p.isGliding() || p.isFlying() ? o.vy * ticks
                : o.hop * Math.min(ticks, 1.5 + 4 * Math.max(0, Math.abs(o.hop) - 0.5));
        Location to = new Location(feet.getWorld(), feet.getX() + clamp(o.vx * ticks, -6, 6), feet.getY() + clamp(up, -6, 6),
                feet.getZ() + clamp(o.vz * ticks, -6, 6), feet.getYaw(), 0f);
        o.ownAt = move(o.own, o.ownAt, to);
    }

    /**
     * True for a player who rides something they don't steer (a minecart, the back of a boat). Their own game shows them
     * late then, later even than an orb that is sent to where they are, so theirs is held back a little instead of sent ahead.
     */
    private static boolean carried(Player p) {
        Entity ride = p.getVehicle();
        if (ride == null) return false;
        List<Entity> riders = ride.getPassengers();
        return ride instanceof Minecart || (!riders.isEmpty() && !p.equals(riders.get(0)));
    }

    /** The last of these runs. */
    private static long latest(long[] runs) {
        long last = LONG_AGO;
        for (long run : runs) last = Math.max(last, run);
        return last;
    }

    /**
     * A player casts an ability: the orb at their side flies forward for a moment.
     * @return false if they have no orb at their side (it is hidden or turned off, or orbs circle them instead)
     */
    public boolean cast(Player p, boolean ultimate) {
        if (!(orbs.get(p.getUniqueId()) instanceof Beside o)) return false;
        startFlare(o, o.run + 1, ultimate);
        return true;
    }

    /** Where the orb at a player's side is right now, or null if they have none (see cast). */
    public Location orbAt(Player p) {
        if (!(orbs.get(p.getUniqueId()) instanceof Beside o) || o.pose == null) return null;
        return around(p.getLocation(), place(o, o.run, o.pose));
    }

    // ------------------------------------------------------------------ orbs that circle the player (vfx.aura-orb-style: circle)

    /** Ticks between two follows of the player (every other run). The client glides circling orbs over them. */
    private static final int FOLLOW_TICKS = 4;

    /** Circling orbs are sent to where the player will be this many ticks later if they keep going, so they keep up. */
    private static final double CIRCLE_LEAD = 3.0;

    /** The orbs that circle one player. */
    private static final class Circle extends State {
        final Orbit orbit;
        /** Where the orbs were last sent (where the player was heading): they are only sent again when that changes. */
        Location anchor;
        /** The player's feet at the last follow, to tell how fast they move. */
        Location last;
        /** Per orb: how far it has turned around itself, the run that was for, and what glow it was last sent. */
        final float[] turn;
        final double[] turnedAt;
        final boolean[] glowing;
        final int[] glowRgb;

        Circle(Power power, List<ItemDisplay> displays, Location feet, long born) {
            super(power, displays, born);
            this.orbit = Orbit.of(power);
            this.anchor = feet;
            this.last = feet;
            int n = displays.size();
            turn = new float[n];
            turnedAt = new double[n];
            glowing = new boolean[n];
            glowRgb = new int[n];
            for (int i = 0; i < n; i++) {
                turn[i] = i;
                turnedAt[i] = born;
                glowing[i] = displays.get(i).isGlowing();
                glowRgb[i] = glowing[i] ? power.theme().rawPrimary().asRGB() : -1;
            }
        }
    }

    /** What is the same for every circling orb of one player in one run. */
    private record Frame(double dist, double height, double center, float size, boolean sneaking, boolean react,
                         boolean glow) {}

    /** One run of the orbs that circle a player. */
    private void tickCircle(Player p, Power power, long tick) {
        Location feet = p.getLocation();
        feet.setYaw(0f);
        feet.setPitch(0f);
        int count = count();
        Circle o;
        if (orbs.get(p.getUniqueId()) instanceof Circle c && c.power == power && c.displays.size() == count && !broken(c, feet)) {
            o = c;
        } else {
            remove(p);
            o = appear(p, power, count, feet, tick);
        }
        boolean react = react();
        // the orbs circle the middle of the body: lower while sneaking, swimming or flying with an elytra
        double height = p.getHeight();
        Frame f = new Frame(distance(), height, height * 0.55, size(), p.isSneaking(), react, orbGlow());
        // every 4 ticks (every other run): after the player, and a look at their abilities. Every move is sent to every
        // player nearby, so following every 2 ticks was a big part of the lag where many players stand together.
        if (tick % 2 == 0) follow(o, feet);
        if (tick % 2 == 0 || o.charge[0] == null) readCharges(p, power, o, tick, react);

        int load = plugin.displays().load();
        Theme t = power.theme();
        List<ItemDisplay> list = o.displays;
        int n = list.size();
        // runs between two steps of one orb (twice as long while the server is busy, see Displays.load)
        int step = o.orbit.step() * (load >= 1 ? 2 : 1);
        boolean birth = tick == o.born + 1;
        boolean flyingOut = tick <= o.born + BIRTH;
        // while the player runs or flies, every orb alike leaves a stream of light behind (none while the server is
        // overloaded)
        boolean trails = load < 2 && !flyingOut && o.speed > 0.15;
        int trailEvery = o.speed > 0.35 ? 3 : 6;
        if (o.orbit == Orbit.VOID) trailEvery = Math.max(2, trailEvery / 2);
        for (int i = 0; i < n; i++) {
            ItemDisplay d = list.get(i);
            int s = slotOf(i) - 1;
            double target;
            int ticks;
            if (birth) {
                // out of the middle of the player to their places
                target = tick + BIRTH;
                ticks = BIRTH * 2;
            } else if (flyingOut) {
                target = -1;
                ticks = 0;
            } else if (o.flareAt == tick || (react && (o.readyAt[s] == tick || o.wokeAt[s] == tick))) {
                // a cast, or its ability is ready again: at once
                target = tick + 1.5;
                ticks = 3;
            } else if ((tick + i) % step == 0) {
                // the next step of its flight: the client glides it there until the step after
                target = tick + step;
                ticks = step * 2;
            } else {
                target = -1;
                ticks = 0;
            }
            if (target >= 0) fly(o, d, i, n, target, ticks, f, t);
            if (react && o.readyAt[s] == tick && !flyingOut) {
                Vector3f at = flight(o, i, n, tick + 1.5, f);
                burst(feet.clone().add(at.x, at.y, at.z), t, o.wokeAt[s] == tick);
            }
            if (trails && (tick + i) % trailEvery == 0) {
                Vector3f at = flight(o, i, n, tick, f);
                plugin.displays().sprite(feet.clone().add(at.x, at.y, at.z), i % 2 == 0 ? t.primary() : t.accent(), 170,
                        0.12f, 8);
            }
        }
    }

    /**
     * Sends circling orbs after the player: to where they will be CIRCLE_LEAD ticks from now if they keep going (their speed
     * over the last 4 ticks), so the orbs arrive together with them instead of trailing behind.
     */
    private static void follow(Circle o, Location feet) {
        double vx = (feet.getX() - o.last.getX()) / FOLLOW_TICKS;
        double vy = (feet.getY() - o.last.getY()) / FOLLOW_TICKS;
        double vz = (feet.getZ() - o.last.getZ()) / FOLLOW_TICKS;
        o.last = feet.clone();
        double flat = Math.sqrt(vx * vx + vz * vz);
        // more than 3 blocks a tick is a teleport, not a run: no guessing then
        if (flat > 3 || Math.abs(vy) > 3) {
            vx = 0;
            vy = 0;
            vz = 0;
            flat = 0;
        }
        o.speed = flat;
        // up and down only a little (a jump turns around fast)
        Location to = feet.clone().add(clamp(vx * CIRCLE_LEAD, -4, 4), clamp(vy * 1.5, -0.6, 0.6),
                clamp(vz * CIRCLE_LEAD, -4, 4));
        if (o.anchor.distanceSquared(to) < 1.0E-4) return;
        o.anchor = to;
        for (ItemDisplay d : o.displays) d.teleport(to);
    }

    /** How far casts have whirled circling orbs further around by run t: each cast adds a turn that eases in. */
    private static double whirl(State o, double t) {
        double u = clamp((t - o.flareAt) / (o.ultFlare ? ULT_FLARE : FLARE), 0, 1);
        return o.whirled + (o.ultFlare ? 2.4 : 0.9) * (1 - (1 - u) * (1 - u));
    }

    /**
     * Gives circling orb i its shape at run `target` and lets the client glide it there over `ticks` ticks. 1.45.4: every
     * orb looks the same whatever its ability does: the same size, path, pace and full light (and with vfx.aura-orb-glow
     * the same glow).
     */
    private static void fly(Circle o, ItemDisplay d, int i, int n, double target, int ticks, Frame f, Theme t) {
        // it turns around itself, every orb at the same pace
        double rate = 0.2;
        o.turn[i] += (float) (rate * Math.max(0, target - o.turnedAt[i]));
        o.turnedAt[i] = target;
        Quaternionf rot = new Quaternionf().rotateY(o.turn[i]).rotateX((float) (0.3 * Math.sin(target * 0.1 + i)));
        // gently breathing, with a short pop when its ability is ready again
        int s = slotOf(i) - 1;
        double grow = 1 + 0.04 * Math.sin(target * 0.2 + i);
        if (f.react()) grow *= popped(target, o.readyAt[s], o.wokeAt[s]);
        float scale = (float) (f.size() * grow);
        d.setInterpolationDelay(0);
        d.setInterpolationDuration(ticks);
        d.setTransformation(new Transformation(flight(o, i, n, target, f), rot, new Vector3f(scale, scale, scale),
                new Quaternionf()));
        boolean glow = f.glow();
        if (glow != o.glowing[i]) {
            d.setGlowing(glow);
            o.glowing[i] = glow;
        }
        if (glow) {
            Color color = t.rawPrimary();
            int rgb = color.asRGB();
            if (rgb != o.glowRgb[i]) {
                d.setGlowColorOverride(color);
                o.glowRgb[i] = rgb;
            }
        }
    }

    /**
     * Where circling orb i is at run t, from the player's feet: its power's pattern, a cast's flare and sneaking (tucked
     * in). 1.45.4: every orb stays on the pattern whatever its ability does.
     */
    private static Vector3f flight(Circle o, int i, int n, double t, Frame f) {
        Vector3f at = o.orbit.at(i, n, t, f.dist(), f.height(), whirl(o, t));
        double flare = flare(o, t);
        double out = (f.sneaking() ? 0.78 : 1.0) * (1 + (o.ultFlare ? 0.85 : 0.5) * flare);
        double y = at.y + (o.ultFlare ? 0.75 : 0.12) * flare;
        return new Vector3f((float) (at.x * out), (float) (f.center() + y), (float) (at.z * out));
    }

    /** The ability circling orb i stands for: 1, 2, 3 (the ultimate), then again. */
    private static int slotOf(int i) {
        return i % Power.SLOTS + 1;
    }

    /** Makes the orbs that circle a player. */
    private Circle appear(Player p, Power power, int count, Location feet, long tick) {
        List<ItemDisplay> list = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            ItemDisplay d = speck(p, power, feet, new Quaternionf());
            d.setTeleportDuration(FOLLOW_TICKS);
            list.add(d);
        }
        Circle o = new Circle(power, list, feet.clone(), tick);
        orbs.put(p.getUniqueId(), o);
        return o;
    }
}
