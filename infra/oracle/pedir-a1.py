# Roda no servidor pequeno, por temporizador: UM pedido da máquina ARM gratuita por vez.
# Autentica pela identidade da própria máquina (sem chave guardada). Ao conseguir, desliga o temporizador.
import json
import pathlib
import subprocess
import sys
import time

import oci

BASE = pathlib.Path("/var/lib/pedir-a1")
cfg = json.loads((BASE / "config.json").read_text())
state_file = BASE / "estado.json"
state = json.loads(state_file.read_text()) if state_file.exists() else {"tentativas": 0}


def finish(result: str, stop: bool = False) -> None:
    state.update(ultimo=result, quando=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), encerrado=stop)
    state_file.write_text(json.dumps(state, indent=1))
    print(result)
    if stop:
        subprocess.run(["systemctl", "disable", "--now", "pedir-a1.timer"], check=False)
    sys.exit(0)


signer = oci.auth.signers.InstancePrincipalsSecurityTokenSigner()
compute = oci.core.ComputeClient({}, signer=signer, retry_strategy=oci.retry.NoneRetryStrategy())

# Já existe uma ARM (mesmo desligada)? Nunca pedir a segunda: passaria do limite gratuito.
dead = ("TERMINATED", "TERMINATING")
existing = oci.pagination.list_call_get_all_results(compute.list_instances, cfg["compartment"]).data
arm = [i for i in existing if i.shape == cfg["shape"] and i.lifecycle_state not in dead]
if arm:
    finish(f"CONSEGUIDA: {arm[0].id} ({arm[0].lifecycle_state})", stop=True)

# Reveza o grupo de máquinas físicas, para não insistir sempre no mesmo lugar cheio.
places = [None, "FAULT-DOMAIN-1", "FAULT-DOMAIN-2", "FAULT-DOMAIN-3"]
place = places[state["tentativas"] % len(places)]
state["tentativas"] += 1
m = oci.core.models
try:
    vm = compute.launch_instance(
        m.LaunchInstanceDetails(
            compartment_id=cfg["compartment"],
            availability_domain=cfg["ad"],
            fault_domain=place,
            display_name=cfg["name"],
            shape=cfg["shape"],
            shape_config=m.LaunchInstanceShapeConfigDetails(ocpus=cfg["ocpus"], memory_in_gbs=cfg["memory"]),
            source_details=m.InstanceSourceViaImageDetails(image_id=cfg["image"]),
            create_vnic_details=m.CreateVnicDetails(subnet_id=cfg["subnet"], assign_public_ip=True),
            metadata={"ssh_authorized_keys": cfg["ssh"]},
            instance_options=m.InstanceOptions(are_legacy_imds_endpoints_disabled=True),
        )
    ).data
    finish(f"CONSEGUIDA: {vm.id} ({vm.lifecycle_state})", stop=True)
except oci.exceptions.ServiceError as e:
    if "capacity" in (e.message or "").lower() or e.status == 429:
        finish(f"sem vaga ({place or 'qualquer lugar'}): {e.status} {e.message}")
    # Limite ou permissão: insistir não resolve.
    finish(f"PAROU: {e.status} {e.code} {e.message}", stop=e.status in (400, 401, 403, 404))
