import argparse
import re

from google import genai
from google.auth.exceptions import DefaultCredentialsError
from google.genai import types
from google.genai.errors import APIError


def print_job(job: types.TuningJob) -> int:
    print(f"Job: {job.name}\nState: {job.state}")
    if job.tuned_model and job.tuned_model.endpoint:
        print(f"GEMINI_TUNED_ENDPOINT={job.tuned_model.endpoint}")
    if job.error:
        print(f"Cloud job error ({job.error.code}): {job.error.message}")
        return 1
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Submit or inspect a SmartRes Google Cloud tuning job.")
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create", help="Preview a job, or submit it with --submit.")
    create.add_argument("--project", required=True)
    create.add_argument("--location", choices=("us", "eu"), default="us")
    create.add_argument("--train-uri", required=True, help="Cloud Storage URI of train.jsonl.")
    create.add_argument("--submit", action="store_true", help="Create the billed Cloud job.")
    status = commands.add_parser("status", help="Get state and endpoint of an existing job.")
    status.add_argument("job_name")
    args = parser.parse_args()

    base_model = "gemini-3.5-flash-lite"
    if args.command == "create":
        if not re.fullmatch(r"gs://[\w.-]+/[^\s]+\.jsonl", args.train_uri):
            parser.error("--train-uri must be a gs:// URI pointing to a .jsonl object")
        project, location = args.project, args.location
        if not args.submit:
            print(f"Preview only: project={project}, location={location}, model={base_model}")
            print(f"Training data: {args.train_uri}")
            return 0
    else:
        job_path = re.fullmatch(r"projects/([\w-]+)/locations/(us|eu)/tuningJobs/[\w-]+", args.job_name)
        if not job_path:
            parser.error("Pass the full job name printed by the create command")
        project, location = job_path.groups()

    try:
        api_version = "v1beta1" if args.command == "create" else "v1"
        with genai.Client(enterprise=True, project=project, location=location,
                          http_options=types.HttpOptions(api_version=api_version)) as client:
            if args.command == "status":
                return print_job(client.tunings.get(name=args.job_name))
            job = client.tunings.tune(
                base_model=base_model,
                training_dataset=types.TuningDataset(gcs_uri=args.train_uri),
                config=types.CreateTuningJobConfig(tuned_model_display_name="smartres-menu-chatbot"),
            )
            return print_job(job)
    except DefaultCredentialsError:
        print("Missing Google Cloud ADC. Run gcloud auth application-default login for the authorized account.")
        return 2
    except APIError as error:
        print(f"Google Cloud request failed (HTTP {error.code}). Check project, API/IAM, billing, and bucket access.")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
