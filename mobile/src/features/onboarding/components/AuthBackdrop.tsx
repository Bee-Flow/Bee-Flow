/**
 * What sits behind a signed-out screen.
 *
 * The web sign-in is a still honeycomb in two opposite corners, drawn in the
 * theme's ink at 13% and faded out towards the card (agent-hub/src/pages/login/
 * LoginChrome.tsx), over the theme's own ground. The phone draws the same: a
 * 160° gradient from bgPrimary through bgSecondary to bgTertiary, and the two
 * patches of comb on top. Nothing moves, so there is no reduce-motion case and
 * nothing runs on the JS thread while somebody types a password.
 *
 * Drawn in react-native-svg, which the app already ships (Charts, QrCode). The
 * lightness is the one the app already resolved for the organisation (Day or
 * Night, tokens.ts), so the ink is whatever readable colour the theme has.
 */

import React, { useId, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, LinearGradient, Mask, Path, Pattern, RadialGradient, Rect, Stop } from 'react-native-svg';

import { useTheme } from '@/core/theme/ThemeProvider';

/** The web's own cell: one hexagon and the stem down to the next row, 56 by 97. */
const CELL = { width: 56, height: 97, path: 'M28 0 56 16.17V48.5L28 64.67 0 48.5V16.17ZM28 64.67V97' } as const;

/** Ink strength of the comb, the web's `opacity-[0.13]`. */
const COMB_OPACITY = 0.13;

/**
 * The two patches. `fade` is where the mask turns transparent, as a fraction
 * of the patch's farthest-corner radius (the web's 68% and 66%).
 */
const PATCHES = [
    { id: 'top', corner: 'top-right', maxWidth: 760, widthShare: 0.9, height: 620, fade: 0.68 },
    { id: 'bottom', corner: 'bottom-left', maxWidth: 520, widthShare: 0.7, height: 440, fade: 0.66 },
] as const;

/** The web's CSS size for a patch: at most `maxWidth`, at most `widthShare` of the viewport. */
export function patchWidth(patch: { maxWidth: number; widthShare: number }, viewportWidth: number): number {
    return Math.min(patch.maxWidth, viewportWidth * patch.widthShare);
}

function Honeycomb({ patch, colour, viewportWidth }: { patch: (typeof PATCHES)[number]; colour: string; viewportWidth: number }) {
    // Gradient and pattern ids are global on Android: one set per mounted patch.
    const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
    const width = patchWidth(patch, viewportWidth);
    const top = patch.corner === 'top-right';
    return (
        <View style={[styles.patch, top ? styles.topRight : styles.bottomLeft]}>
            <Svg width={width} height={patch.height}>
                <Defs>
                    <Pattern id={`comb-${uid}`} width={CELL.width} height={CELL.height} patternUnits="userSpaceOnUse">
                        <Path d={CELL.path} fill="none" stroke={colour} strokeWidth={1} />
                    </Pattern>
                    {/* Farthest-corner ellipse from the patch's corner: radius √2 in each axis. */}
                    <RadialGradient id={`fade-${uid}`} cx={top ? '1' : '0'} cy={top ? '0' : '1'} r="1.414" gradientUnits="objectBoundingBox">
                        <Stop offset="0" stopColor="#ffffff" stopOpacity="1" />
                        <Stop offset={String(patch.fade)} stopColor="#ffffff" stopOpacity="0" />
                    </RadialGradient>
                    <Mask id={`mask-${uid}`} x="0" y="0" width={width} height={patch.height} maskUnits="userSpaceOnUse">
                        <Rect x={0} y={0} width={width} height={patch.height} fill={`url(#fade-${uid})`} />
                    </Mask>
                </Defs>
                <Rect
                    x={0}
                    y={0}
                    width={width}
                    height={patch.height}
                    fill={`url(#comb-${uid})`}
                    opacity={COMB_OPACITY}
                    mask={`url(#mask-${uid})`}
                />
            </Svg>
        </View>
    );
}

export function AuthBackdrop() {
    const theme = useTheme();
    const { width, height } = useWindowDimensions();
    const { bgPrimary, bgSecondary, bgTertiary, textPrimary, glass } = theme.colors;

    // 160deg in CSS points down and slightly right: the gradient's direction
    // vector is (sin160°, -cos160°) ≈ (0.34, 0.94), which is what the SVG
    // start/end points below describe in the box's own coordinates.
    const base = useMemo(
        () => (
            <Svg style={StyleSheet.absoluteFill} width={width} height={height}>
                <Defs>
                    <LinearGradient id="bf-auth-base" x1="0" y1="0" x2="0.34" y2="0.94">
                        <Stop offset="0" stopColor={bgPrimary} />
                        <Stop offset="0.5" stopColor={bgSecondary} />
                        <Stop offset="1" stopColor={bgTertiary} />
                    </LinearGradient>
                </Defs>
                <Rect x={0} y={0} width={width} height={height} fill="url(#bf-auth-base)" />
            </Svg>
        ),
        [bgPrimary, bgSecondary, bgTertiary, width, height],
    );

    return (
        <View style={StyleSheet.absoluteFill} pointerEvents="none" testID="auth-backdrop">
            {/* A glass theme's bgPrimary is literally `transparent`, and an SVG
                stop of "transparent" resolves to transparent BLACK, so the
                gradient is skipped there and the comb floats on the blur. */}
            {glass ? null : base}
            {PATCHES.map((patch) => (
                <Honeycomb key={patch.id} patch={patch} colour={textPrimary} viewportWidth={width} />
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    patch: { position: 'absolute' },
    topRight: { top: 0, right: 0 },
    bottomLeft: { bottom: 0, left: 0 },
});
