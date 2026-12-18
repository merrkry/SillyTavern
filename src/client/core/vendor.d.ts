declare module '@iconfu/svg-inject' {
    const SVGInject: any;
    export default SVGInject;
}

declare module 'droll' {
    const droll: {
        validate(formula: string): boolean;
        parse(formula: string): any;
        roll(formula: string): any;
    };
    export default droll;
}
