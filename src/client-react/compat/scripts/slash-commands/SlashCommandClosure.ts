import { executeSlashCommandsWithOptions } from '../../../services/slash-commands.js';
import { SlashCommandAbortController } from './SlashCommandAbortController.js';
import { SlashCommandBreakController } from './SlashCommandBreakController.js';
import { SlashCommandClosureResult } from './SlashCommandClosureResult.js';
import { SlashCommandScope } from './SlashCommandScope.js';

export class SlashCommandClosure {
    scope: SlashCommandScope;
    rawText: string;
    abortController: SlashCommandAbortController;
    breakController: SlashCommandBreakController;
    argumentList: any[] = [];
    providedArgumentList: any[] = [];
    source?: string;

    constructor(scope?: SlashCommandScope, rawText = '') {
        this.scope = scope ?? new SlashCommandScope();
        this.rawText = rawText;
        this.abortController = new SlashCommandAbortController();
        this.breakController = new SlashCommandBreakController();
    }

    getCopy(): SlashCommandClosure {
        const copy = new SlashCommandClosure(new SlashCommandScope(this.scope), this.rawText);
        copy.argumentList = [...this.argumentList];
        copy.providedArgumentList = [...this.providedArgumentList];
        copy.source = this.source;
        return copy;
    }

    async execute(): Promise<SlashCommandClosureResult> {
        if (!this.rawText) {
            return new SlashCommandClosureResult({ pipe: this.scope.pipe });
        }
        const res = await executeSlashCommandsWithOptions(this.rawText);
        return new SlashCommandClosureResult({
            pipe: res?.pipe ?? '',
            isAborted: Boolean(res?.isAborted),
            abortReason: res?.abortReason,
        });
    }

    toString(): string {
        return this.rawText;
    }
}

export default SlashCommandClosure;
