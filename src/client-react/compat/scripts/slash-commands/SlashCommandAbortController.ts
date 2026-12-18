export class SlashCommandAbortController extends AbortController {
    isQuiet = false;
    reason?: unknown;

    override abort(reason?: unknown, isQuiet = false): void {
        this.isQuiet = isQuiet;
        this.reason = reason;
        super.abort(reason);
    }
}

export default SlashCommandAbortController;
