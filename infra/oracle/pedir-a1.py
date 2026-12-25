# Roda no servidor pequeno, por temporizador: UM pedido de máquina gratuita por vez,
# revezando entre as que ainda faltam (config.json). Autentica pela identidade da própria
# máquina (sem chave guardada). Com todas conseguidas, desliga o temporizador.
import json
import pathlib
import subprocess
import sys
import time

import oci

BASE = pathlib.Path("/var/lib/pedir-a1")
cfg = json.loads((BASE / "config.json").read_text())
state_file = BASE / "estado.json"
state = json.loads(state_file.read_text()) if state_file.exists() else {}
state.setdefault("tentativas", 0)
state.setdefault("conseguidas", {})


def finish(result: str, stop: bool = False) -> None:
    state.update(ultimo=result, quando=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), encerrado=stop)
    state_file.write_text(json.dumps(state, indent=1))
    print(result)
    if stop:
        subprocess.run(["systemctl", "disable", "--now", "pedir-a1.timer"], check=False)
    sys.exit(0)


signer = oci.auth.signers.InstancePrincipalsSecurityTokenSigner()
compute = oci.core.ComputeClient({}, signer=signer, retry_strategy=oci.retry.NoneRetryStrategy())

# Já chegou ao número gratuito daquele formato (mesmo desligada)? Nunca pedir outra.
dead = ("TERMINATED", "TERMINATING")
existing = [
    i
    for i in oci.pagination.list_call_get_all_results(compute.list_instances, cfg["compartment"]).data
    if i.lifecycle_state not in dead
]
missing = []
for want in cfg["maquinas"]:
    found = [i for i in existing if i.display_name == want["name"]]
    if found:
        state["conseguidas"][want["name"]] = f"{found[0].id} ({found[0].lifecycle_state})"
    elif sum(i.shape == want["shape"] for i in existing) < want["gratuitas"]:
        missing.append(want)
if not missing:
    finish("CONSEGUIDAS todas", stop=True)

# Reveza a máquina e, a cada volta, o grupo de máquinas físicas.
places = [None, "FAULT-DOMAIN-1", "FAULT-DOMAIN-2", "FAULT-DOMAIN-3"]
turn = state["tentativas"]
want = missing[turn % len(missing)]
place = places[turn // len(missing) % len(places)]
state["tentativas"] += 1
label = f"{want['name']} ({place or 'qualquer lugar'})"
m = oci.core.models
flex = {"shape_config": m.LaunchInstanceShapeConfigDetails(ocpus=want["ocpus"], memory_in_gbs=want["memory"])} if "ocpus" in want else {}
try:
    vm = compute.launch_instance(
        m.LaunchInstanceDetails(
            compartment_id=cfg["compartment"],
            availability_domain=cfg["ad"],
            fault_domain=place,
            display_name=want["name"],
            shape=want["shape"],
            source_details=m.InstanceSourceViaImageDetails(image_id=want["image"]),
            create_vnic_details=m.CreateVnicDetails(subnet_id=cfg["subnet"], assign_public_ip=want["ip"]),
            metadata={"ssh_authorized_keys": cfg["ssh"]},
            instance_options=m.InstanceOptions(are_legacy_imds_endpoints_disabled=True),
            **flex,
        )
    ).data
    state["conseguidas"][want["name"]] = f"{vm.id} ({vm.lifecycle_state})"
    finish(f"CONSEGUIDA: {label}", stop=len(missing) == 1)
except oci.exceptions.ServiceError as e:
    if "capacity" in (e.message or "").lower() or e.status == 429:
        finish(f"sem vaga: {label}: {e.status} {e.message}")
    # Limite ou permissão: insistir não resolve.
    finish(f"PAROU: {label}: {e.status} {e.code} {e.message}", stop=e.status in (400, 401, 403, 404))
