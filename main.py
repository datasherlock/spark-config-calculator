# MIT License
#
# Copyright (c) 2024 www.jeromerajan.com
#
# Author: Jerome Rajan
# Created: 2024
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.




from elements.executor import SparkExecutorConfig
from utils.utils import *
import streamlit as st
import math
import copy


def main():
    set_page_header_format()

    left, middle, right = st.columns([0.3, 0.35, 0.4])
    left_container = left.container(border=True)
    right_container = right.container(border=True)
    middle_container = middle.container(border=True)

    with left_container:
        cluster, node, executor = st.tabs(["Cluster Configuration", "Node Configuration", "Executor Configuration"])

        # Original configuration
        executor_obj = SparkExecutorConfig(cluster, node, executor)
        executor_obj.configure_cluster()  # Configures cluster settings
        executor_obj.configure_node()  # Configures node settings
        executor_obj.configure_executor()  # Configures executor settings

    st.markdown("""---""")

    with middle_container:
        # Display the checkbox based on the capacity scheduler used
        revise_executor_memory = st.checkbox(
            "Tune spark.executor.memory?") if executor_obj.capacity_scheduler == "Default Resource Calculator" else None

        if revise_executor_memory:

            revised_spark_onheap_memory = convert_to_megabytes(
                st.text_input("Revised spark.executor.memory", value=str(executor_obj.spark_onheap_memory) + 'm'))
            revised, results = st.tabs(["Revised Configurations", "Recommended configurations"])
            # Calculate recommendations for original configuration
            executor_obj.calculate_recommendations(results)
            revised_executor_obj = copy.deepcopy(executor_obj)
            revised_executor_obj.spark_onheap_memory = revised_spark_onheap_memory
        else:
            results, revised = st.tabs(["Recommended configurations", " "])
            # Calculate recommendations for original configuration
            executor_obj.calculate_recommendations(results)

        # Display original recommendations
        if executor_obj.df is not None:
            with results:

                submit_job_button = display_utilisation_scorecard(
                    total_yarn_memory_mb=executor_obj.total_yarn_memory_mb,
                    total_memory_utilised=executor_obj.total_memory_utilised,
                    total_cores_utilised=executor_obj.total_cores_utilised,
                    total_physical_cores=executor_obj.total_physical_cores, key="default")

                write_dataframe(executor_obj.df)

                if submit_job_button:
                    job_submission_display_tabs(executor_obj.df, executor_obj.cluster_name, executor_obj.region)

        # Revised configuration
        if revise_executor_memory:
            #revised_executor_obj = copy.deepcopy(executor_obj)

            with revised:
                # Display revised recommendations

                # revised_executor_obj.configure_executor()  # Use the revised spark_onheap_memory

                # Calculate recommendations for revised configuration
                revised_executor_obj.calculate_recommendations(revised, revised=True)

                if revised_executor_obj.df is not None:

                    submit_job_button_rev = display_utilisation_scorecard(
                        total_yarn_memory_mb=revised_executor_obj.total_yarn_memory_mb,
                        total_memory_utilised=revised_executor_obj.total_memory_utilised,
                        total_cores_utilised=revised_executor_obj.total_cores_utilised,
                        total_physical_cores=revised_executor_obj.total_physical_cores, key="revised")
                    write_dataframe(revised_executor_obj.df)
                    if submit_job_button_rev:
                        # Handle revised job submission logic here
                        job_submission_display_tabs(revised_executor_obj.df, revised_executor_obj.cluster_name,
                                                    revised_executor_obj.region)


    with right_container:
        st.subheader("Is that enough?")
        input_data_size_raw = st.text_input("What is the total size of the data you are going to process?", value='1t', help='e.g. 2048m, 2g, 1t, 1p')
        input_data_size = convert_to_megabytes(input_data_size_raw)
        if_joins = st.radio("Do you have any complex joins or aggregations that result in shuffling?",
                            options=["Yes", "No"])
        if_cache = st.radio("Are you caching or persisting data?", options=["Yes", "No"])
        if_others = st.radio("Does your job have multiple reshuffling operations or is very complex overall?",
                             options=["Yes", "No"])

        if_join_factor = 1.2 if if_joins == "Yes" else 0
        if_cache_factor = 0.4 if if_cache == "Yes" else 0
        if_others_factor = 0.4 if if_others == "Yes" else 0
        complexity_factor = if_join_factor + if_cache_factor + if_others_factor + 1

        try:
            exp_num_executors = revised_executor_obj.spark_num_executors if revise_executor_memory else executor_obj.spark_num_executors
            exp_spark_executor_memory = revised_executor_obj.spark_onheap_memory if revise_executor_memory else executor_obj.spark_onheap_memory

        except:
            exp_num_executors = executor_obj.spark_num_executors
            exp_spark_executor_memory = executor_obj.spark_onheap_memory

        if math.ceil((input_data_size / exp_num_executors) * complexity_factor * (
                1 + executor_obj.spark_executor_memory_overhead_percent)) > exp_spark_executor_memory:
            st.warning(f"""
            You are working with insufficient cluster capacity and run the risk of poor performance because of high disk IO
            or job failures due to frequent OOMs. Your workloads requires approx {math.ceil((input_data_size / exp_num_executors) * complexity_factor * (
                1 + executor_obj.spark_executor_memory_overhead_percent))/1024:.2f}g per executor but your executor only has {exp_spark_executor_memory/1024:.2f}g.
            Also consider increasing the Spark Overhead memory if your executor size starts becoming bigger to avoid risk of OOM errors.
            """)
        else:
            st.info(f"""Your cluster size is sufficient""")

        #workload_details_explanation(complexity_factor, executor_obj, exp_num_executors, input_data_size)

        learn_more_button_col, onheap_button_col = st.columns(2)

        if learn_more_button_col.button("Click To Learn More"): workload_details_explanation(complexity_factor, executor_obj, exp_num_executors, input_data_size/1024)
        onheap_button = onheap_button_col.button("Onheap Memory Split")
        if onheap_button:
            try:
                revised_executor_obj.memory_breakdown_guidance()
            except UnboundLocalError as e:
                executor_obj.memory_breakdown_guidance()

    set_footer()


if __name__ == "__main__":
    main()
