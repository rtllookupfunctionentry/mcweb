package net.minecraft.network.protocol.common.custom;

import java.util.IdentityHashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.network.codec.StreamCodec;
import net.minecraft.network.protocol.common.ClientboundCustomPayloadPacket;
import net.minecraft.resources.Identifier;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.food.FoodData;

/**
 * AppleSkin's food sync (MC-Web mods): the server sends each player their
 * saturation and exhaustion, which vanilla never sends (saturation only rides
 * along when health or food changes, exhaustion not at all).
 *
 * <p>Registered in the gameplay custom-payload codec (build.gradle hooks the
 * empty {@code types -> {}} lambda in {@code ClientboundCustomPayloadPacket}),
 * so this build's server and client both know it. A client without it (an
 * older build joining this host) reads {@code mcweb:food} as a
 * {@code DiscardedPayload} and drops it without a word.</p>
 */
public record BrowserFoodPayload(float saturation, float exhaustion) implements CustomPacketPayload {
    public static final CustomPacketPayload.Type<BrowserFoodPayload> TYPE =
            new CustomPacketPayload.Type<>(Identifier.fromNamespaceAndPath("mcweb", "food"));
    public static final StreamCodec<FriendlyByteBuf, BrowserFoodPayload> STREAM_CODEC =
            CustomPacketPayload.codec(BrowserFoodPayload::write, BrowserFoodPayload::new);

    /** Exhaustion changes every tick while running; a few updates a second are plenty for the HUD. */
    private static final int MIN_INTERVAL = 4;
    private static final Map<ServerPlayer, float[]> SENT = new IdentityHashMap<>();
    private static int pruneTimer;

    private BrowserFoodPayload(final FriendlyByteBuf buffer) {
        this(buffer.readFloat(), buffer.readFloat());
    }

    private void write(final FriendlyByteBuf buffer) {
        buffer.writeFloat(this.saturation);
        buffer.writeFloat(this.exhaustion);
    }

    @Override
    public CustomPacketPayload.Type<BrowserFoodPayload> type() {
        return TYPE;
    }

    /** ClientboundCustomPayloadPacket.GAMEPLAY_STREAM_CODEC's type list, before the codec is built. */
    @SuppressWarnings({"rawtypes", "unchecked"})
    public static void register(final List types) {
        types.add(new CustomPacketPayload.TypeAndCodec<>(TYPE, STREAM_CODEC));
    }

    /** ServerPlayer.doTick, every server tick for every player. */
    public static void serverTick(final ServerPlayer player) {
        if (++pruneTimer >= 200) {
            pruneTimer = 0;
            for (Iterator<ServerPlayer> it = SENT.keySet().iterator(); it.hasNext(); ) {
                if (it.next().hasDisconnected()) {
                    it.remove();
                }
            }
        }
        if (player.connection == null) {
            return;
        }
        FoodData food = player.getFoodData();
        float saturation = food.getSaturationLevel();
        float exhaustion = food.exhaustionLevel;
        float[] sent = SENT.get(player);
        if (sent == null) {
            sent = new float[]{-1.0F, -1.0F, MIN_INTERVAL};
            SENT.put(player, sent);
        }
        sent[2]++;
        boolean saturationChanged = sent[0] != saturation;
        boolean exhaustionChanged = Math.abs(sent[1] - exhaustion) >= 0.01F;
        if (saturationChanged || exhaustionChanged && sent[2] >= MIN_INTERVAL) {
            sent[0] = saturation;
            sent[1] = exhaustion;
            sent[2] = 0;
            player.connection.send(new ClientboundCustomPayloadPacket(new BrowserFoodPayload(saturation, exhaustion)));
        }
    }
}
