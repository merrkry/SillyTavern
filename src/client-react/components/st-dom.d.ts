import 'react';

declare module 'react' {
    interface HTMLAttributes<T> {
        mesid?: string;
        swipeid?: string;
        ch_name?: string;
        is_user?: string;
        is_system?: string;
        force_avatar?: string;
        type?: string;
    }
}
