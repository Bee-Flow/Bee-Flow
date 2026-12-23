import type { VNodeChild } from 'vue';

// TypeScript 7 checks nested JSX as a children prop. Vue's automatic JSX
// runtime passes it to h() as VNode children, including on HTML and SVG elements.
declare module 'vue' {
    interface SVGAttributes {
        children?: VNodeChild;
    }
    interface HTMLAttributes {
        children?: VNodeChild;
    }
}
