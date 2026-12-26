"""Optional offline comparison. Only the synthetic evaluation fixture is read."""
import json
import os
from pathlib import Path
import sys

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

import torch
from transformers import AutoModel, AutoTokenizer


@torch.inference_mode()
def compare(folder):
    fixture = Path(__file__).resolve().parents[1] / "test" / "resume-relevance.json"
    data = json.loads(fixture.read_text(encoding="utf-8"))
    documents = [" ".join(line for section in profile.values() for line in section)
                 for profile in data["profiles"].values()]
    documents.extend(job["title"] + " " + job["description"] for job in data["jobs"])
    tokenizer = AutoTokenizer.from_pretrained(folder, local_files_only=True)
    model = AutoModel.from_pretrained(folder, local_files_only=True, use_safetensors=True).eval()
    tokens = tokenizer(documents, padding=True, truncation=True, max_length=256, return_tensors="pt")
    hidden = model(**tokens).last_hidden_state
    # Mean pool non-padding tokens, then take cosine similarities.
    mask = tokens["attention_mask"].unsqueeze(-1)
    vectors = torch.nn.functional.normalize((hidden * mask).sum(1) / mask.sum(1))
    count = len(data["profiles"])
    scores = vectors[:count] @ vectors[count:].T
    return {"name": "MiniLM-L6-v2 cosine", "scores": dict(zip(data["profiles"], scores.tolist()))}


if __name__ == "__main__":
    model_path = sys.argv[1] if len(sys.argv) > 1 else "sentence-transformers/all-MiniLM-L6-v2"
    print(json.dumps(compare(model_path)))
