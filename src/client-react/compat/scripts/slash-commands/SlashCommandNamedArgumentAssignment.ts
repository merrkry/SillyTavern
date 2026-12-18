export class SlashCommandNamedArgumentAssignment {
    name: string;
    value: any;
    start?: number;
    end?: number;

    constructor(props: Partial<SlashCommandNamedArgumentAssignment> = {}) {
        this.name = props.name ?? '';
        this.value = props.value ?? '';
        this.start = props.start;
        this.end = props.end;
    }

    static fromProps(props: Partial<SlashCommandNamedArgumentAssignment>): SlashCommandNamedArgumentAssignment {
        return new SlashCommandNamedArgumentAssignment(props);
    }
}

export default SlashCommandNamedArgumentAssignment;
