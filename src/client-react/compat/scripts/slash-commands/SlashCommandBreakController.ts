export class SlashCommandBreakController {
    isBroken = false;
    breakResult: unknown = undefined;

    break(result?: unknown): void {
        this.isBroken = true;
        this.breakResult = result;
    }

    reset(): void {
        this.isBroken = false;
        this.breakResult = undefined;
    }
}

export default SlashCommandBreakController;
