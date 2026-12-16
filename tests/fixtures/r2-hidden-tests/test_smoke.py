"""Organizer-only smoke fixture used when validating the Docker grader image."""

import unittest

from pipeline import retriever


class HiddenSmokeTests(unittest.TestCase):
    def test_reference_pipeline_is_loaded_from_the_submission_workspace(self):
        pipeline = retriever.RetrievalPipeline()
        pipeline.index_documents([{"id": "safe", "department": "CSE", "text": "retrieval safety protocol"}])
        self.assertEqual(pipeline.search("retrieval safety")[0]["document_id"], "safe")
