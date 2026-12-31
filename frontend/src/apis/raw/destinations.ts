import BaseApi from "./base";
import client from "./client";

// Destination bodies are JSON, unlike the form posts of BaseApi.
class DestinationsApi extends BaseApi {
  constructor() {
    super("/system/destinations");
  }

  async list() {
    const response = await this.get<DataWrapper<Destination.Item[]>>("");
    return response.data;
  }

  async events() {
    return this.get<Destination.Catalog>("/events");
  }

  async create(destination: Destination.Input) {
    await client.axios.post(this.prefix, destination, {
      reportsOwnError: true,
    });
  }

  async update(id: number, changes: Destination.Changes) {
    await client.axios.patch(this.prefix, changes, { params: { id } });
  }

  async remove(id: number) {
    await client.axios.delete(this.prefix, { params: { id } });
  }

  async test(destination: Pick<Destination.Input, "kind" | "config">) {
    await client.axios.post(`${this.prefix}/test`, destination, {
      reportsOwnError: true,
    });
  }
}

const destinationsApi = new DestinationsApi();
export default destinationsApi;
