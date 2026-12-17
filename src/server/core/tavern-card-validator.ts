/**
 * Validates the data structure of character cards.
 * Supported specs: V1, V2, V3
 *
 * @link https://github.com/malfoyslastname/character-card-spec-v2
 */
export class TavernCardValidator {
    #lastValidationError: string | null = null;
    public card: any;

    constructor(card: unknown) {
        this.card = card;
    }

    /**
     * Field that caused the validation to fail.
     */
    get lastValidationError(): string | null {
        return this.#lastValidationError;
    }

    /**
     * Validate against V1, V2, or V3 spec.
     * Returns specification version number (1, 2, or 3) if valid, or false otherwise.
     */
    validate(): 1 | 2 | 3 | false {
        this.#lastValidationError = null;

        if (this.validateV1()) {
            return 1;
        }

        if (this.validateV2()) {
            return 2;
        }

        if (this.validateV3()) {
            return 3;
        }

        return false;
    }

    /**
     * Validate against V1 specification.
     */
    validateV1(): boolean {
        if (!this.card || typeof this.card !== 'object') {
            this.#lastValidationError = 'card';
            return false;
        }
        const requiredFields = ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example'];
        return requiredFields.every((field) => {
            if (!Object.hasOwn(this.card, field)) {
                this.#lastValidationError = field;
                return false;
            }
            return true;
        });
    }

    /**
     * Validate against V2 specification.
     */
    validateV2(): boolean {
        return (
            this.#validateSpecV2() &&
            this.#validateSpecVersionV2() &&
            this.#validateDataV2() &&
            this.#validateCharacterBookV2()
        );
    }

    /**
     * Validate against V3 specification.
     */
    validateV3(): boolean {
        return this.#validateSpecV3() && this.#validateSpecVersionV3() && this.#validateDataV3();
    }

    #validateSpecV2(): boolean {
        if (this.card?.spec !== 'chara_card_v2') {
            this.#lastValidationError = 'spec';
            return false;
        }
        return true;
    }

    #validateSpecVersionV2(): boolean {
        if (this.card.spec_version !== '2.0') {
            this.#lastValidationError = 'spec_version';
            return false;
        }
        return true;
    }

    #validateDataV2(): boolean {
        const data = this.card.data;

        if (!data || typeof data !== 'object') {
            this.#lastValidationError = 'No tavern card data found';
            return false;
        }

        const requiredFields = [
            'name',
            'description',
            'personality',
            'scenario',
            'first_mes',
            'mes_example',
            'creator_notes',
            'system_prompt',
            'post_history_instructions',
            'alternate_greetings',
            'tags',
            'creator',
            'character_version',
            'extensions',
        ];
        const isAllRequiredFieldsPresent = requiredFields.every((field) => {
            if (!Object.hasOwn(data, field)) {
                this.#lastValidationError = `data.${field}`;
                return false;
            }
            return true;
        });

        return (
            isAllRequiredFieldsPresent &&
            Array.isArray(data.alternate_greetings) &&
            Array.isArray(data.tags) &&
            typeof data.extensions === 'object' &&
            data.extensions !== null
        );
    }

    #validateCharacterBookV2(): boolean {
        const characterBook = this.card.data.character_book;

        if (!characterBook) {
            return true;
        }

        const requiredFields = ['extensions', 'entries'];
        const isAllRequiredFieldsPresent = requiredFields.every((field) => {
            if (!Object.hasOwn(characterBook, field)) {
                this.#lastValidationError = `data.character_book.${field}`;
                return false;
            }
            return true;
        });

        return (
            isAllRequiredFieldsPresent &&
            Array.isArray(characterBook.entries) &&
            typeof characterBook.extensions === 'object' &&
            characterBook.extensions !== null
        );
    }

    #validateSpecV3(): boolean {
        if (this.card?.spec !== 'chara_card_v3') {
            this.#lastValidationError = 'spec';
            return false;
        }
        return true;
    }

    #validateSpecVersionV3(): boolean {
        const version = Number(this.card.spec_version);
        if (Number.isNaN(version) || version < 3.0 || version >= 4.0) {
            this.#lastValidationError = 'spec_version';
            return false;
        }
        return true;
    }

    #validateDataV3(): boolean {
        const data = this.card.data;

        if (!data || typeof data !== 'object') {
            this.#lastValidationError = 'No tavern card data found';
            return false;
        }

        return true;
    }
}
