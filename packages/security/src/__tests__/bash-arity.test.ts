import { describe, it, expect } from "bun:test"
import { prefix, extractCommand } from "../bash-arity"

describe("prefix", () => {
  it("returns empty array for empty tokens", () => {
    expect(prefix([])).toEqual([])
  })

  it("returns first token for unknown command", () => {
    expect(prefix(["unknowncmd"])).toEqual(["unknowncmd"])
  })

  it("extracts arity-1 commands correctly", () => {
    expect(prefix(["cat", "file.txt"])).toEqual(["cat"])
    expect(prefix(["ls", "-la"])).toEqual(["ls"])
  })

  it("extracts arity-2 commands correctly", () => {
    expect(prefix(["git", "checkout", "main"])).toEqual(["git", "checkout"])
    expect(prefix(["npm", "install", "--save"])).toEqual(["npm", "install"])
  })

  it("extracts arity-3 commands correctly", () => {
    expect(prefix(["npm", "run", "dev", "--flag"])).toEqual(["npm", "run", "dev"])
    expect(prefix(["aws", "s3", "ls"])).toEqual(["aws", "s3", "ls"])
  })

  it("uses longest matching prefix", () => {
    expect(prefix(["git", "config", "user.name"])).toEqual(["git", "config", "user.name"])
    expect(prefix(["git", "stash", "pop"])).toEqual(["git", "stash", "pop"])
  })
})

describe("extractCommand", () => {
  it("extracts from command string", () => {
    expect(extractCommand("npm run dev")).toBe("npm run dev")
    expect(extractCommand("git checkout main")).toBe("git checkout")
    expect(extractCommand("touch foo.txt")).toBe("touch")
  })

  it("handles extra whitespace", () => {
    expect(extractCommand("  npm   install  ")).toBe("npm install")
  })

  it("handles empty string", () => {
    expect(extractCommand("")).toBe("")
  })
})

describe("DevOps commands (P4-7)", () => {
  describe("ansible", () => {
    it("ansible is arity 1", () => {
      expect(extractCommand("ansible all -m ping")).toBe("ansible")
    })
    it("ansible-playbook is arity 1", () => {
      expect(extractCommand("ansible-playbook site.yml -i inventory")).toBe("ansible-playbook")
    })
    it("ansible-galaxy is arity 2", () => {
      expect(extractCommand("ansible-galaxy install community.general")).toBe("ansible-galaxy install")
    })
    it("ansible-vault is arity 2", () => {
      expect(extractCommand("ansible-vault encrypt secrets.yml")).toBe("ansible-vault encrypt")
    })
    it("ansible-config is arity 2", () => {
      expect(extractCommand("ansible-config view")).toBe("ansible-config view")
    })
  })

  describe("vagrant", () => {
    it("vagrant is arity 2", () => {
      expect(extractCommand("vagrant up")).toBe("vagrant up")
      expect(extractCommand("vagrant ssh")).toBe("vagrant ssh")
      expect(extractCommand("vagrant halt")).toBe("vagrant halt")
      expect(extractCommand("vagrant destroy --force")).toBe("vagrant destroy")
    })
  })

  describe("crossplane", () => {
    it("crossplane is arity 2", () => {
      expect(extractCommand("crossplane install configuration registry.example.com/xp")).toBe("crossplane install")
    })
  })

  describe("istioctl", () => {
    it("istioctl is arity 2", () => {
      expect(extractCommand("istioctl analyze")).toBe("istioctl analyze")
      expect(extractCommand("istioctl version")).toBe("istioctl version")
    })
  })

  describe("kubectl subcommands", () => {
    it("kubectl get (arity 2 from parent)", () => {
      expect(extractCommand("kubectl get pods")).toBe("kubectl get")
      expect(extractCommand("kubectl get deployments --all-namespaces")).toBe("kubectl get")
    })
    it("kubectl describe (arity 2 from parent)", () => {
      expect(extractCommand("kubectl describe pod my-pod")).toBe("kubectl describe")
    })
    it("kubectl apply (arity 2 from parent)", () => {
      expect(extractCommand("kubectl apply -f deployment.yaml")).toBe("kubectl apply")
    })
    it("kubectl delete (arity 2 from parent)", () => {
      expect(extractCommand("kubectl delete pod my-pod")).toBe("kubectl delete")
    })
    it("kubectl logs (arity 2 from parent)", () => {
      expect(extractCommand("kubectl logs my-pod -f")).toBe("kubectl logs")
    })
    it("kubectl exec (arity 2 from parent)", () => {
      expect(extractCommand("kubectl exec my-pod -- ls")).toBe("kubectl exec")
    })
    it("kubectl port-forward (arity 2 from parent)", () => {
      expect(extractCommand("kubectl port-forward svc/my-svc 8080:80")).toBe("kubectl port-forward")
    })
    it("kubectl auth (arity 3)", () => {
      expect(extractCommand("kubectl auth can-i list pods")).toBe("kubectl auth can-i")
    })
    it("kubectl certificate (arity 3)", () => {
      expect(extractCommand("kubectl certificate approve my-cert")).toBe("kubectl certificate approve")
    })
    it("kubectl config (arity 3)", () => {
      expect(extractCommand("kubectl config use-context my-context")).toBe("kubectl config use-context")
      expect(extractCommand("kubectl config view")).toBe("kubectl config view")
    })
  })

  describe("helm subcommands", () => {
    it("helm install (arity 2 from parent)", () => {
      expect(extractCommand("helm install my-release ./chart")).toBe("helm install")
    })
    it("helm upgrade (arity 2 from parent)", () => {
      expect(extractCommand("helm upgrade my-release ./chart")).toBe("helm upgrade")
    })
    it("helm uninstall (arity 2 from parent)", () => {
      expect(extractCommand("helm uninstall my-release")).toBe("helm uninstall")
    })
    it("helm repo (arity 3)", () => {
      expect(extractCommand("helm repo add stable https://charts.helm.sh/stable")).toBe("helm repo add")
      expect(extractCommand("helm repo list")).toBe("helm repo list")
    })
    it("helm registry (arity 3)", () => {
      expect(extractCommand("helm registry login ghcr.io")).toBe("helm registry login")
    })
  })

  describe("terraform subcommands", () => {
    it("terraform init (arity 2 from parent)", () => {
      expect(extractCommand("terraform init -upgrade")).toBe("terraform init")
    })
    it("terraform plan (arity 2 from parent)", () => {
      expect(extractCommand("terraform plan -out tfplan")).toBe("terraform plan")
    })
    it("terraform apply (arity 2 from parent)", () => {
      expect(extractCommand("terraform apply tfplan")).toBe("terraform apply")
    })
    it("terraform state (arity 3)", () => {
      expect(extractCommand("terraform state list")).toBe("terraform state list")
      expect(extractCommand("terraform state mv a.b a.c")).toBe("terraform state mv")
    })
  })

  describe("other DevOps tools", () => {
    it("docker-compose is arity 2", () => {
      expect(extractCommand("docker-compose up -d")).toBe("docker-compose up")
      expect(extractCommand("docker-compose down")).toBe("docker-compose down")
    })
    it("k3d is arity 2, k3d cluster is arity 3", () => {
      expect(extractCommand("k3d cluster create my-cluster")).toBe("k3d cluster create")
    })
    it("k9s is arity 1", () => {
      expect(extractCommand("k9s --namespace default")).toBe("k9s")
    })
    it("kail is arity 1", () => {
      expect(extractCommand("kail --pod my-pod")).toBe("kail")
    })
    it("stern is arity 1", () => {
      expect(extractCommand("stern .* --namespace kube-system")).toBe("stern")
    })
    it("tilt is arity 2", () => {
      expect(extractCommand("tilt up")).toBe("tilt up")
      expect(extractCommand("tilt down")).toBe("tilt down")
    })
    it("oc is arity 2", () => {
      expect(extractCommand("oc get pods")).toBe("oc get")
      expect(extractCommand("oc apply -f config.yaml")).toBe("oc apply")
    })
    it("argocd is arity 2, argocd app is arity 3", () => {
      expect(extractCommand("argocd app sync my-app")).toBe("argocd app sync")
      expect(extractCommand("argocd app list")).toBe("argocd app list")
      expect(extractCommand("argocd repo add https://github.com/org/repo")).toBe("argocd repo")
    })
    it("flux is arity 2", () => {
      expect(extractCommand("flux reconcile source git")).toBe("flux reconcile")
      expect(extractCommand("flux bootstrap github")).toBe("flux bootstrap")
    })
    it("nomad is arity 2, nomad job is arity 3", () => {
      expect(extractCommand("nomad job run job.nomad")).toBe("nomad job run")
      expect(extractCommand("nomad agent -dev")).toBe("nomad agent")
    })
    it("packer is arity 2", () => {
      expect(extractCommand("packer build image.json")).toBe("packer build")
      expect(extractCommand("packer validate image.json")).toBe("packer validate")
    })
    it("talosctl is arity 2", () => {
      expect(extractCommand("talosctl gen config")).toBe("talosctl gen")
      expect(extractCommand("talosctl bootstrap")).toBe("talosctl bootstrap")
    })
    it("kn is arity 2", () => {
      expect(extractCommand("kn service create my-svc")).toBe("kn service")
      expect(extractCommand("kn revision list")).toBe("kn revision")
    })
    it("tkn is arity 2", () => {
      expect(extractCommand("tkn task start my-task")).toBe("tkn task")
      expect(extractCommand("tkn pipeline start my-pipeline")).toBe("tkn pipeline")
    })
    it("helmfile is arity 2", () => {
      expect(extractCommand("helmfile sync")).toBe("helmfile sync")
      expect(extractCommand("helmfile apply")).toBe("helmfile apply")
    })
    it("cosign is arity 2", () => {
      expect(extractCommand("cosign sign my-image")).toBe("cosign sign")
      expect(extractCommand("cosign verify my-image")).toBe("cosign verify")
    })
    it("trivy is arity 2", () => {
      expect(extractCommand("trivy image my-image")).toBe("trivy image")
      expect(extractCommand("trivy fs .")).toBe("trivy fs")
    })
    it("terragrunt is arity 2", () => {
      expect(extractCommand("terragrunt apply")).toBe("terragrunt apply")
      expect(extractCommand("terragrunt plan")).toBe("terragrunt plan")
    })
    it("opentofu is arity 2", () => {
      expect(extractCommand("opentofu plan")).toBe("opentofu plan")
      expect(extractCommand("opentofu apply")).toBe("opentofu apply")
    })
    it("opa is arity 2", () => {
      expect(extractCommand("opa eval 'data'")).toBe("opa eval")
      expect(extractCommand("opa check policy.rego")).toBe("opa check")
    })
    it("yq is arity 2", () => {
      expect(extractCommand("yq e '.foo' file.yaml")).toBe("yq e")
      expect(extractCommand("yq eval '.bar' file.yaml")).toBe("yq eval")
    })
    it("jq is arity 1", () => {
      expect(extractCommand("jq '.foo' file.json")).toBe("jq")
    })
    it("velero is arity 2", () => {
      expect(extractCommand("velero backup create my-backup")).toBe("velero backup")
      expect(extractCommand("velero restore create --from-backup my-backup")).toBe("velero restore")
    })
  })
})