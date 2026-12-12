import Docker from "dockerode";
import { buildGraph } from "./graph.js";

const docker = new Docker({ host: "127.0.0.1", port: 2375 });

buildGraph(docker)
  .then((graph) => console.log(JSON.stringify(graph, null, 2)))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
