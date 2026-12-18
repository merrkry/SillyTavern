export class SlashCommandClosureResult {
    pipe: any;
    isAborted: boolean;
    abortReason?: string;
    isQuietlyAborted: boolean;
    isBreak: boolean;

    constructor(
        props: {
            pipe?: any;
            isAborted?: boolean;
            abortReason?: string;
            isQuietlyAborted?: boolean;
            isBreak?: boolean;
        } = {},
    ) {
        this.pipe = props.pipe ?? '';
        this.isAborted = Boolean(props.isAborted);
        this.abortReason = props.abortReason;
        this.isQuietlyAborted = Boolean(props.isQuietlyAborted);
        this.isBreak = Boolean(props.isBreak);
    }
}

export default SlashCommandClosureResult;
