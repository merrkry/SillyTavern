import { executeSlashCommandsWithOptions } from '../../../../services/slash-commands.js';
import { QuickReplySet } from './src/QuickReplySet.js';

export const quickReplyApi = {
    listSets(): string[] {
        return QuickReplySet.list.map((s) => s.name);
    },
    getSetByName(name: string): QuickReplySet | undefined {
        return QuickReplySet.get(name);
    },
    listGlobalSets(): string[] {
        return QuickReplySet.list.map((s) => s.name);
    },
    listChatSets(): string[] {
        return [];
    },
    listQuickReplies(setName: string): string[] {
        const set = QuickReplySet.get(setName);
        return set ? set.qrList.map((q) => String(q?.label ?? '')) : [];
    },
    getQrByLabel(setName: string, label: string): any {
        const set = QuickReplySet.get(setName);
        return set?.qrList.find((q) => q?.label === label) ?? null;
    },
    async executeQuickReply(setName: string, label: string): Promise<string> {
        const qr = this.getQrByLabel(setName, label);
        if (!qr?.message) return '';
        const res = await executeSlashCommandsWithOptions(String(qr.message));
        return String(res?.pipe ?? '');
    },
};

export { QuickReplySet };
