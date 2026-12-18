export class QuickReplySet {
    static list: QuickReplySet[] = [];
    name: string;
    qrList: any[];
    nosend: boolean;
    before: boolean;
    injectInput: boolean;
    color: string;
    onlyBorderColor: boolean;

    constructor(props: Partial<QuickReplySet> = {}) {
        this.name = props.name ?? '';
        this.qrList = Array.isArray(props.qrList) ? props.qrList : [];
        this.nosend = Boolean(props.nosend);
        this.before = Boolean(props.before);
        this.injectInput = Boolean(props.injectInput);
        this.color = props.color ?? 'transparent';
        this.onlyBorderColor = Boolean(props.onlyBorderColor);
    }

    static get(name: string): QuickReplySet | undefined {
        return QuickReplySet.list.find((s) => s.name === name);
    }

    static from(props: Partial<QuickReplySet>): QuickReplySet {
        return new QuickReplySet(props);
    }
}

export default QuickReplySet;
