const GOOGLE_MODELS_PAGE_SIZE = 1000;

export interface GoogleModel {
    id: string;
    name: string;
    supportedGenerationMethods?: string[];
    [key: string]: unknown;
}

export interface GoogleModelsFetchResponse {
    ok: boolean;
    status: number;
    statusText: string;
    json(): Promise<unknown>;
}

export type GoogleModelsFetch = (url: string) => Promise<GoogleModelsFetchResponse>;

export class GoogleModelsHttpError extends Error {
    readonly status: number;
    readonly statusText: string;

    constructor(status: number, statusText: string) {
        super(`Google AI Studio models endpoint returned ${status} ${statusText}`.trim());
        this.name = 'GoogleModelsHttpError';
        this.status = status;
        this.statusText = statusText;
    }
}

export class GoogleModelsResponseError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'GoogleModelsResponseError';
    }
}

interface GoogleModelsPage {
    models?: unknown;
    nextPageToken?: unknown;
}

/**
 * Fetches every page of Google AI Studio models and converts supported models.
 */
export async function fetchGoogleModels(
    modelsUrl: string | URL,
    fetchImpl: GoogleModelsFetch = fetch,
): Promise<GoogleModel[]> {
    const requestUrl = new URL(modelsUrl);
    requestUrl.searchParams.set('pageSize', String(GOOGLE_MODELS_PAGE_SIZE));
    requestUrl.searchParams.delete('pageToken');

    const models: Array<Record<string, unknown>> = [];
    const pageTokens = new Set<string>();
    let pageNumber = 1;

    while (true) {
        let response: GoogleModelsFetchResponse;

        try {
            response = await fetchImpl(requestUrl.toString());
        } catch (cause) {
            throw new GoogleModelsResponseError(`Failed to fetch Google AI Studio models page ${pageNumber}.`, {
                cause,
            });
        }

        if (!response.ok) {
            throw new GoogleModelsHttpError(response.status, response.statusText);
        }

        let data: GoogleModelsPage | null;
        try {
            data = (await response.json()) as GoogleModelsPage | null;
        } catch (cause) {
            throw new GoogleModelsResponseError(`Failed to parse Google AI Studio models page ${pageNumber}.`, {
                cause,
            });
        }

        if (!data || !Array.isArray(data.models)) {
            throw new GoogleModelsResponseError(
                `Google AI Studio models page ${pageNumber} has an invalid models field.`,
            );
        }

        models.push(...(data.models as Array<Record<string, unknown>>));

        const nextPageToken = data.nextPageToken;
        if (nextPageToken === undefined || nextPageToken === '') {
            break;
        }
        if (typeof nextPageToken !== 'string') {
            throw new GoogleModelsResponseError(
                `Google AI Studio models page ${pageNumber} has an invalid nextPageToken.`,
            );
        }
        if (pageTokens.has(nextPageToken)) {
            throw new GoogleModelsResponseError(
                `Google AI Studio models pagination repeated token on page ${pageNumber}.`,
            );
        }

        pageTokens.add(nextPageToken);
        requestUrl.searchParams.set('pageToken', nextPageToken);
        pageNumber++;
    }

    return models
        .filter((model) => {
            const methods = model?.supportedGenerationMethods;
            return Array.isArray(methods) && methods.includes('generateContent');
        })
        .map((model, index) => {
            if (typeof model.name !== 'string') {
                throw new GoogleModelsResponseError(`Google AI Studio model at index ${index} has an invalid name.`);
            }

            return {
                ...model,
                name: model.name,
                id: model.name.replace('models/', ''),
            };
        });
}
