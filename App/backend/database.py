from pymongo import MongoClient, ReturnDocument
import os
from dotenv import load_dotenv
from bson import ObjectId
load_dotenv()
uri = os.getenv("MONGODB_URI")
client = MongoClient(uri)

client.admin.command("ping")

db = client["CrediGuard"]
customer_records = db["customer_records"]
customers = db["customers"]
assessments = db["assessments"]
counters = db["counters"]

customers.create_index("customer_id", unique=True)
# ----- Customer CRUD ----- #
def add_customer(customer_data: dict):
    customer_id = generate_customer_id()
    customer_data['customer_id'] = customer_id
    customers.insert_one(customer_data)
    return customer_id

def get_customers():
    result = list(customers.find({}))

    for customer in result:
        customer["_id"] = str(customer["_id"])

    return result

def get_customer(customer_id: str):
    result = customers.find_one({"customer_id": customer_id})
    result['_id'] = str(result['_id'])
    return result

def update_customer(customer_id: str, customer_details: dict):
    customer_details = customer_details.copy()
    customer_details.pop("_id", None)
    customer_details.pop("customer_id", None)

    if not customer_details:
        return None

    result = customers.update_one(
        {"customer_id": customer_id},
        {"$set": customer_details}
    )

    return (result.matched_count, result.modified_count)

def delete_customer(customer_id: str):
    if customers.find_one({"customer_id": customer_id}) is None:
        return None

    cascade_1 = assessments.delete_many({"customer_id": customer_id})

    cascade_2 = customer_records.delete_many({"customer_id": customer_id})

    result = customers.delete_one({"customer_id": customer_id})

    return {"customer_deleted": result.deleted_count,"records_deleted": cascade_2.deleted_count,"assessments_deleted": cascade_1.deleted_count}

def generate_customer_id():
    counters.update_one({"_id": "customer_id"},
                        {"$setOnInsert": {"sequence": 0}}, upsert=True)
    result = counters.find_one_and_update({"_id": "customer_id"},
                                          {"$inc" : {"sequence": 1}},
                                           return_document= ReturnDocument.AFTER, upsert=True)
    val = result['sequence']

    return f"CG{val:06d}"

# ----- Customer Record CRUD ----- #

def add_customer_record(customer_id: str, customer_record: dict):
    if customers.find_one({"customer_id" : customer_id}) is None:
        return None
    customer_record['customer_id'] = customer_id
    result = customer_records.insert_one(customer_record)
    return str(result.inserted_id)

def get_customer_records(customer_id: str):
    result = list(customer_records.find({"customer_id": customer_id}))

    for record in result:
        record["_id"] = str(record["_id"])

    return result

def get_customer_record(customer_id: str, record_id: str):
    result = customer_records.find_one({"customer_id" : customer_id, "_id" : ObjectId(record_id)})
    result['_id'] = str(result['_id'])
    return result

def update_customer_record(customer_id: str, record_id: str, updated_data: dict):
    updated_data = updated_data.copy()

    updated_data.pop('_id', None)
    updated_data.pop("customer_id", None)

    if not updated_data:
        return None
    
    if customers.find_one({'customer_id': customer_id}) is None:
        return None
    if customer_records.find_one({'_id': ObjectId(record_id), "customer_id": customer_id}) is None:
        return None

    result = customer_records.update_one({'_id': ObjectId(record_id), 'customer_id': customer_id}, {"$set": updated_data})

    return (result.matched_count, result.modified_count)

def delete_customer_record(customer_id: str, record_id: str):
    if customer_records.find_one({"_id": ObjectId(record_id),"customer_id": customer_id}) is None:
        return None

    cascade = assessments.delete_many({"customer_id": customer_id,"record_id": ObjectId(record_id)})

    result = customer_records.delete_one({"_id": ObjectId(record_id),"customer_id": customer_id})

    return {"record_count": result.deleted_count,"assessment_count": cascade.deleted_count}

# ----- Assessment CRUD ----- #

def add_assessment(customer_id: str, record_id: str, assessment: dict):
    if customers.find_one({"customer_id": customer_id}) is None:
        return None
    if customer_records.find_one({"_id" : ObjectId(record_id), "customer_id": customer_id}) is None:
        return None
    assessment = assessment.copy()
    assessment['customer_id'] = customer_id
    assessment['record_id'] = ObjectId(record_id)
    result = assessments.insert_one(assessment)
    return str(result.inserted_id)

def get_customer_assessments(customer_id: str):
    results = assessments.find({"customer_id": customer_id})

    for result in results:
        result['_id'] = str(result['_id'])
    
    return list(results)

def get_record_assessments(customer_id: str, record_id: str):
    results = assessments.find({"customer_id": customer_id, "record_id": ObjectId(record_id)})
    for result in results:
        result['_id'] = str(result['_id'])
    return list(results)

def get_assessment(customer_id: str, assessment_id: str):
    result = assessments.find_one({"customer_id": customer_id, "_id": ObjectId(assessment_id)})
    result['_id'] = str(result['_id'])
    return result

def delete_assessment(customer_id: str,assessment_id: str):
    result = assessments.delete_one({"customer_id": customer_id, "_id": ObjectId(assessment_id)})
    return result.deleted_count