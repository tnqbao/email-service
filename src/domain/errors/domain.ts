export class Domain extends Error {
    constructor(message: string) {
        super(message);
        this.name = "Domain";
    }
}