import Docker from "dockerode";

const docker = new Docker({ host: "127.0.0.1", port: 2375 });

async function main() {
  const containers = await docker.listContainers({ all: true });
  const networks = await docker.listNetworks();

  console.log(`containers: ${containers.length}`);
  for (const c of containers) {
    const name = c.Names?.[0]?.replace(/^\//, "") ?? c.Id.slice(0, 12);
    console.log(`- ${name} | ${c.Image} | ${c.State} | ${c.Status}`);
  }

  console.log(`\nnetworks: ${networks.length}`);
  for (const n of networks) {
    console.log(`- ${n.Name} (${n.Driver})`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
