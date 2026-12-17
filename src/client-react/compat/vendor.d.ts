declare module 'droll' {
    export interface DrollFormula {
        numDice: number;
        numSides: number;
        modifier: number;
        minResult: number;
        maxResult: number;
        avgResult: number;
    }

    export interface DrollResult {
        rolls: number[];
        modifier: number;
        total: number;
        toString(): string;
    }

    const droll: {
        parse(formula: string): DrollFormula | false;
        validate(formula: string): boolean;
        roll(formula: string): DrollResult | false;
    };

    export default droll;
}

declare module '@iconfu/svg-inject' {
    const SVGInject: any;
    export default SVGInject;
}

interface Window {
    SillyTavern?: {
        getContext: () => any;
        libs?: Record<string, any>;
        llm?: any;
        [key: string]: any;
    };
    toastr?: {
        info: (msg: string, title?: string, opts?: any) => any;
        success: (msg: string, title?: string, opts?: any) => any;
        warning: (msg: string, title?: string, opts?: any) => any;
        error: (msg: string, title?: string, opts?: any) => any;
        clear?: () => void;
        [key: string]: any;
    };
    $?: any;
    jQuery?: any;
}
